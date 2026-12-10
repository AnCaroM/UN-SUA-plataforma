"""Hardware frames captured from the installed SEC-C, plus balance edge cases."""
import csv
import io
import json
from types import SimpleNamespace
from unittest.mock import Mock
import pytest
from unsua.demand import BASE,COUNT,decode_power,SecMeterAdapter,poll_meter,chart,export
from unsua.saj import dashboard,reader,connection_config
from unsua.storage import AcquisitionError

# Captured 2026-11-23 17:41 Bogotá, while the R6 was unreachable.
NIGHT=[0,0,0,0,0,0,0,0,0,0,2142,0,0,2142,0,0,0,0,0,0,1156,1036,6003,0,1002,0,1198,835,1111,496,6003,0,402,0,551,728,1218,707,6003,0,738,0,849,871]

def put(words,address,value):
    n=value & 0xFFFFFFFF
    words[address-BASE:address-BASE+2]=[n>>16,n&65535]

def frame(generation,grid):
    r=NIGHT.copy()
    put(r,0x848B,10000);put(r,0x848D,generation);put(r,0x8496,grid);put(r,0x8493,generation+grid)
    for a,p in zip((0x84A1,0x84A9,0x84B1),(grid,0,0)):put(r,a,p)
    return r

def adapter(words=NIGHT):
    c=Mock();c.connect.return_value=True
    c.read_holding_registers.return_value=SimpleNamespace(isError=lambda:False,registers=words)
    return SecMeterAdapter({'transport':'tcp','host':'192.168.128.20','port':502,'meter':'sec-c-v1'},c),c

def test_actual_night_frame_and_readonly_snapshot():
    a,c=adapter();s=a.read(60)
    assert s['values']['import_power_w']==s['values']['demand_power_w']==2142
    assert s['values']['generation_power_w']==s['values']['export_power_w']==0
    assert s['values']['phases'][0]['voltage_v']==115.6
    assert s['raw']['0x848A']==NIGHT
    assert [v[0] for v in c.method_calls]==['connect','read_holding_registers','close']
    c.read_holding_registers.assert_called_once_with(BASE,count=COUNT,device_id=1)

@pytest.mark.parametrize('generation,grid,demand,imported,exported',[(6000,-1500,4500,0,1500),(350,2283,2633,2283,0),(4000,0,4000,0,0),(0,0,0,0,0),(100,-1,99,0,1)])
def test_import_export_sign_and_energy_balance(generation,grid,demand,imported,exported):
    v=decode_power(frame(generation,grid))
    assert [v[k] for k in ('demand_power_w','import_power_w','export_power_w')]==[demand,imported,exported]
    assert v['demand_power_w']==v['generation_power_w']+v['import_power_w']-v['export_power_w']

@pytest.mark.parametrize('change', ['short','invalid_word','meter_off','sum_mismatch','negative_demand','load_mismatch','unknown_rating','missing_generation_with_online_rating'])
def test_reject_bad_frames_not_fake_zero(change):
    r=NIGHT.copy()
    if change=='short':r.pop()
    if change=='invalid_word':r[0]=-1
    if change=='meter_off':r[0x849E-BASE]=0
    if change=='sum_mismatch':put(r,0x8496,5000)
    if change=='negative_demand':r=frame(0,-500)
    if change=='load_mismatch':put(r,0x8493,10000)
    if change=='unknown_rating':put(r,0x848B,5000)
    if change=='missing_generation_with_online_rating':put(r,0x848D,1000) # rating=0 requires mode=0, generation=0
    with pytest.raises(AcquisitionError):decode_power(r)

def test_independent_capture_preserves_night_and_inverter_history(tmp_path):
    db=tmp_path/'saj.db';a,c=adapter()
    poll_meter(a,db,60);assert poll_meter(a,db,60)[0] is None
    c.connect.return_value=False;assert poll_meter(a,db,120)[0] is None
    c.connect.return_value=True;poll_meter(a,db,180)
    d=dashboard(db,hours=1,now=180)
    assert d['latest'] is None and d['state']=='no_attempts' # R6 offline doesn't stop meter
    assert d['demand']['state']=='active' and d['demand']['sampleCount']==2
    assert {p['time']:p['value'] for p in d['demand']['series']['demand_power_w']}=={0:None,60:2142,120:None,180:2142}
    assert dashboard(db,hours=1,now=400)['demand']['state']=='stopped'
    with reader(db) as con:
        assert con.execute('SELECT COUNT(*) FROM saj_samples').fetchone()[0]==0
        assert json.loads(con.execute('SELECT payload FROM saj_meter_samples LIMIT 1').fetchone()[0])['raw']['0x848A']==NIGHT
        rows=list(csv.DictReader(io.StringIO(export(con,60,180))))
        assert len(rows)==2 and rows[0]['generation_power_w']=='0'


def test_split_before_averaging_and_keep_missing_minutes(tmp_path):
    db=tmp_path/'saj.db'
    # A 24h view has 3-minute buckets: both flow directions must survive.
    for t,g in [(86400,1500),(86460,-1500),(86520,0)]:
        a,_=adapter(frame(3000,g));poll_meter(a,db,t)
    with reader(db) as con:
        d=chart(con,0,86520,86520)
    v={k:next(p['value'] for p in points if p['time']==86400) for k,points in d['series'].items()}
    assert v=={'import_power_w':500,'export_power_w':500,'generation_power_w':3000,'demand_power_w':3000,'grid_power_w':0}
    # Skipped minutes blank the affected bucket, even with a valid sample in it.
    a,_=adapter();poll_meter(a,db,86700)
    with reader(db) as con:d=chart(con,0,86880,86880)
    assert all(next(p['value'] for p in points if p['time']==86580) is None for points in d['series'].values())


def test_legacy_read_only_no_migration_and_explicit_profile(tmp_path,monkeypatch):
    import sqlite3
    db=tmp_path/'legacy.db'
    with sqlite3.connect(db) as con:
        con.execute('CREATE TABLE saj_samples(timestamp INTEGER PRIMARY KEY,payload TEXT)')
        assert chart(con,0,60,60)['latest'] is None
        assert len(export(con,0,60).splitlines())==1
        assert not con.execute("SELECT 1 FROM sqlite_master WHERE name='saj_meter_samples'").fetchone()
    config=tmp_path/'connection.json';monkeypatch.setenv('UNSUA_SAJ_CONFIG',str(config))
    config.write_text(json.dumps({'transport':'tcp','host':'192.168.128.20','meter':'sec-c-v1'}))
    assert connection_config()['meter']=='sec-c-v1'
    config.write_text(json.dumps({'transport':'serial','meter':'sec-c-v1'}))
    with pytest.raises(AcquisitionError):connection_config()


def test_sleeping_inverter_label_does_not_stop_meter(tmp_path):
    from unsua.saj import poll_once
    db=tmp_path/'saj.db';a,_=adapter()
    poll_meter(a,db,60)
    asleep=Mock();asleep.read.side_effect=AcquisitionError('SAJ 0x8F00: no response')
    poll_once(asleep,db,60)
    d=dashboard(db,hours=1,now=60)
    assert d['state']=='error' and d['demand']['state']=='active'
    assert d['connection']['state']=='offline'
    assert d['connection']['label']=='Inversor sin respuesta · Vatímetro activo'


def test_stored_meter_frame_that_no_longer_validates_is_a_gap(tmp_path):
    import sqlite3
    db=tmp_path/'saj.db';a,_=adapter()
    for t in (60,120,180):poll_meter(a,db,t)
    with sqlite3.connect(db) as con:
        payload=json.loads(con.execute('SELECT payload FROM saj_meter_samples WHERE timestamp=180').fetchone()[0])
        payload['raw']['0x848A'][0x849E-BASE]=0  # meter frame without voltage
        con.execute('UPDATE saj_meter_samples SET payload=? WHERE timestamp=180',(json.dumps(payload),))
    with reader(db) as con:
        d=chart(con,0,180,240)
        assert d['latest'] is None and d['sampleCount']==2
        assert {p['time']:p['value'] for p in d['series']['demand_power_w']}=={0:None,60:2142,120:2142,180:None}
        assert len(export(con,0,180).splitlines())==3
