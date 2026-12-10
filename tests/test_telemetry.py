"""Regression checks for new measured fields, preserved frames and query behavior."""
import csv
from datetime import datetime
import io
import json
import sqlite3
import pytest
from unsua.saj import decode,enrich,dashboard,poll_once,raw_records,reader,export_csv,CATALOG,ZONE
from unsua.demand import decode_power,enrich as enrich_meter,chart,export,poll_meter,CATALOG as METER_CATALOG
from unsua.agent_tools import MonitoringTools
from test_saj import frames,adapter
from test_demand import NIGHT,adapter as meter_adapter


def test_additional_inverter_fields_and_bitmaps_are_not_averaged(tmp_path):
    _,r=frames()
    r[6:10]=[0,7407,0,7407]
    r[12:18]=[0,187,65,10,10,23]
    r[20:26]=[0,0,128,2048,0,0]
    r[26:29]=[240,0,4]
    v=decode(r)
    assert v['yearly_energy_kwh']==v['monthly_energy_kwh']==74.07
    assert (v['total_work_hours'],v['daily_work_hours'])==(18.7,6.5)
    assert [v[f'fault_word_{i}'] for i in range(1,7)]==[0,0,128,2048,0,0]
    assert v['error_count']==10 and v['settings_sequence']==23
    assert v['additional_energy_kwh']==.04
    # Retained historical frames acquire the new interpretations without SQL updates.
    identity,_=frames()
    sample=enrich({'timestamp':60,'source':'saj_rs485','device':{},'values':{},'raw':{'0x6000':r,'0x8F00':identity}})
    assert sample['values']==v and sample['device']['secondaryFirmware'] is None
    assert sample['device']['mainHardware']==1.21
    assert len(CATALOG)==51
    db=tmp_path/'saj.db';a,c=adapter()
    for t in (86400,86460,86520):poll_once(a,db,t)
    with sqlite3.connect(db) as con:
        for t,code in ((86400,128),(86460,2048),(86520,0)):
            row=json.loads(con.execute('SELECT payload FROM saj_samples WHERE timestamp=?',(t,)).fetchone()[0]);row['raw']['0x6000'][22]=code
            con.execute('UPDATE saj_samples SET payload=? WHERE timestamp=?',(json.dumps(row),t))
    points=dashboard(db,hours=24,now=86520,variable='fault_word_3')['points']
    assert next(p['value'] for p in points if p['time']==86400)==0 # last code, never mean 725.3


def test_meter_actual_current_apparent_pf_and_null_quality():
    v=decode_power(NIGHT)
    assert (v['meter_l1_current_a'],v['meter_l1_apparent_power_va'],v['meter_l1_power_factor'])==(10.36,1198,.835)
    assert v['meter_l2_current_a']==4.96 and len(METER_CATALOG)==24
    r=NIGHT.copy();r[21]=10360 # A generic workbook's wrong current scale must not leak as a measurement.
    r[27]=1500 # invalid PF
    d=decode_power(r)
    assert d['meter_l1_current_a'] is None and d['meter_l1_power_factor'] is None
    assert d['demand_power_w']==2142
    # Old data only had phases; the actual original frame supplies all new fields.
    old={'values':{'phases':[]},'raw':{'0x848A':NIGHT}}
    assert enrich_meter(old)['values']['meter_l3_apparent_power_va']==849


def test_meter_history_comparison_csv_and_agent_use_real_frames(tmp_path):
    db=tmp_path/'saj.db';a,c=meter_adapter()
    for t in (60,120,180):poll_meter(a,db,t)
    d=dashboard(db,hours=1,now=180,meter_variable='meter_l1_current_a',meter_compare=['meter_l2_current_a','meter_l1_power_factor'])['demand']
    assert d['series']['meter_l1_current_a'][-1]['value']==10.36
    assert len({tuple(p['time'] for p in points) for points in d['series'].values()})==1
    with reader(db) as con:
        rows=list(csv.DictReader(io.StringIO(export(con,60,180))))
    assert len(rows)==3 and rows[0]['meter_l1_current_a']=='10.36'
    assert rows[0]['meter_l1_apparent_power_va']=='1198'
    tools=MonitoringTools(path=db,now=datetime.fromtimestamp(181,ZONE))
    history=tools.get_history('meter_l1_current_a',resolution='raw')
    assert history['unit']=='A' and history['summary']['mean']==10.36
    assert history['source']=='saj_sec_c_meter_tcp'
    assert tools.get_current_status()['demand']['units']['meter_l1_power_factor']==''
    for variable,compare in [('unknown',()),('grid_power_w',['bad']),('grid_power_w',[f['key'] for f in METER_CATALOG[:4]])]:
        with pytest.raises(ValueError):chart(None,0,60,60,variable,compare)


def test_raw_download_preserves_both_sources_and_bounds(tmp_path,monkeypatch):
    db=tmp_path/'saj.db';a,_=adapter();m,_=meter_adapter()
    poll_once(a,db,60);poll_meter(m,db,60);poll_meter(m,db,120);poll_once(a,db,180)
    monkeypatch.setattr('unsua.saj.time.time',lambda:180)
    rows=[json.loads(p) for p in raw_records(db,hours=1,start=60,end=120,dataset='all')]
    assert [r['timestamp'] for r in rows]==[60,60,120]
    assert {r['source'] for r in rows}=={'saj_rs485','saj_sec_c_meter_tcp'}
    assert next(r for r in rows if r['source']=='saj_rs485')['raw']['0x6000']==frames()[1]
    assert next(r for r in rows if r['source']=='saj_sec_c_meter_tcp')['raw']['0x848A']==NIGHT
    assert len(list(raw_records(db,hours=1,dataset='inverter')))==2
    assert len(list(raw_records(db,hours=1,dataset='meter')))==2
    with pytest.raises(ValueError):list(raw_records(db,dataset='bad'))
    absent=tmp_path/'absent.db'
    assert list(raw_records(absent))==[] and not absent.exists()
