"""Real captured R6 frames as regression fixtures. No physical IO in tests."""
import json
from datetime import datetime
from types import SimpleNamespace
from unittest.mock import Mock
import pytest
from unsua.storage import AcquisitionError
from unsua.saj import SajAdapter, SERIAL, ZONE, decode, poll_once, dashboard, reader, export_csv


def words(text, count):
    raw = text.encode().ljust(count * 2, b'\0')
    return [int.from_bytes(raw[i:i+2], 'big') for i in range(0, len(raw), 2)]


def frames():
    identity = [45, 10000, 1000, *words(SERIAL, 10), *words('1020229700EN022153', 10), 6210, 2588, 65535, 65535, 1210, 1000]
    regs = [0] * 75
    regs[:4] = [2026, 2838, 3843, 11520]
    regs[0x13] = 2
    regs[0x1D:0x3D] = [0,1234,0,1,999,1199,352,5999,27,409,999,1134,352,6002,13,397,999,1199,361,6002,9,429,999,15,0,5215,2606,493,0,0,0,469]
    regs[0x45:0x4B] = [5145,142,736,3236,199,648]
    return identity, regs


def adapter():
    client = Mock()
    client.connect.return_value = True
    def read(address, *, count, device_id):
        identity, data = frames()
        assert device_id == 1
        values = identity if address == 0x8F00 else data
        assert len(values) == count
        return SimpleNamespace(isError=lambda: False, registers=values)
    client.read_holding_registers.side_effect = read
    return SajAdapter(client), client


def test_captured_frames_scales_and_read_only():
    a, client = adapter()
    sample = a.read(10)
    v = sample['values']
    assert sample['device']['serial'] == SERIAL
    assert sample['device']['displayFirmware'] == 6.21
    assert sample['deviceClock'] == '2026-11-22T15:03:45'
    assert v['ac_power_w'] == 1234
    assert [v['pv1_voltage_v'], v['pv1_current_a'], v['pv1_power_w']] == [514.5,1.42,736]
    assert [v['pv2_voltage_v'], v['pv2_current_a'], v['pv2_power_w']] == [323.6,1.99,648]
    assert v['l2_voltage_v'] == 113.4
    assert v['l3_frequency_hz'] == 60.02
    assert v['power_factor'] == .999
    assert v['heatsink_temperature_c'] == 49.3
    assert v['internal_temperature_c'] == 46.9
    assert [c[0] for c in client.method_calls] == ['connect','read_holding_registers','read_holding_registers','close']
    assert sample['raw']['0x6000'] == frames()[1]


def test_signed_u32_and_unavailable_not_zero():
    _, regs = frames()
    regs[0x1D:0x21] = [1, 2, 65535, 65534]
    regs[0x38] = 65516  # -2 C
    regs[0x45] = 65535
    v = decode(regs)
    assert v['ac_power_w'] == 65538
    assert v['reactive_power_var'] == -2
    assert v['heatsink_temperature_c'] == -2
    assert v['pv1_voltage_v'] is None
    regs[0x1D:0x1F] = [65535,65535]
    assert decode(regs)['ac_power_w'] is None


def test_identity_mismatch_aborts_before_telemetry():
    a, c = adapter()
    a.expected_serial = 'another'
    with pytest.raises(AcquisitionError, match='Identidad'):
        a.read(10)
    assert c.read_holding_registers.call_count == 1
    c.close.assert_called_once()


@pytest.mark.parametrize('kind', ['error','short','timeout'])
def test_failed_frame_not_sample(kind):
    a, c = adapter()
    if kind == 'timeout':
        c.read_holding_registers.side_effect = OSError('disconnected')
    else:
        c.read_holding_registers.side_effect = None
        c.read_holding_registers.return_value = SimpleNamespace(isError=lambda: kind=='error', registers=[1])
    with pytest.raises(AcquisitionError):
        a.read(10)
    c.close.assert_called_once()


def test_persistence_gaps_recovery_and_idempotence(tmp_path):
    db = tmp_path/'saj.db'
    a, c = adapter()
    assert poll_once(a, db, 60)[0]
    c.connect.return_value = False
    assert poll_once(a, db, 120)[0] is None
    failed = dashboard(db, hours=1, now=120)
    assert failed['state'] == 'error'
    assert failed['latest']['timestamp'] == 60
    c.connect.return_value = True
    assert poll_once(a, db, 180)[0]
    assert poll_once(a, db, 180)[0] is None
    data = dashboard(db, hours=1, now=180)
    assert data['sampleCount'] == 2
    assert data['success'] == 66.7
    assert data['state'] == 'active'
    points = {p['time']:p['value'] for p in data['points']}
    assert [points[t] for t in (60,120,180)] == [1234,None,1234]
    assert dashboard(db, now=400)['state'] == 'stopped'
    con = reader(db)
    try:
        raw = json.loads(con.execute('SELECT payload FROM saj_samples LIMIT 1').fetchone()[0])
        assert raw['raw']['0x6000'] == frames()[1]
        assert con.execute('SELECT COUNT(*) FROM saj_attempts').fetchone()[0] == 3
    finally:
        con.close()


def test_web_read_no_database_creation(tmp_path):
    path = tmp_path/'not-created'/'saj.db'
    assert dashboard(path)['state'] == 'no_attempts'
    assert not path.parent.exists()
    assert 'ac_power_w' in export_csv(path)


def test_invalid_query(tmp_path):
    with pytest.raises(ValueError):
        dashboard(tmp_path/'x', variable='bogus')
    with pytest.raises(ValueError):
        dashboard(tmp_path/'x', hours=500)


def test_serial_configuration_matches_installed_api(monkeypatch):
    import inspect
    import pymodbus.client
    original = pymodbus.client.ModbusSerialClient
    captured = {}
    def factory(*args, **kwargs):
        inspect.signature(original).bind(*args, **kwargs)
        captured.update(kwargs)
        return Mock()
    monkeypatch.setattr(pymodbus.client, 'ModbusSerialClient', factory)
    SajAdapter()
    assert captured == dict(baudrate=9600, bytesize=8, parity='N', stopbits=1, timeout=2, retries=0)


def test_short_gap_not_hidden_in_aggregate(tmp_path):
    db=tmp_path/'saj.db'
    a,c=adapter()
    for stamp in range(86580,87300,60):
        c.connect.return_value=stamp!=86700
        poll_once(a,db,stamp)
    points={p['time']:p['value'] for p in dashboard(db,hours=24,now=87240)['points']}
    assert points[86580] is None
    assert points[86760]==1234


def test_daily_counter_and_midnight_are_not_power_integration(tmp_path):
    from datetime import datetime
    from unsua.saj import today_energy, enrich, ZONE
    _,regs=frames()
    regs[0x0A:0x0C]=[0,1234]
    assert decode(regs)['daily_energy_kwh']==12.34
    stamp=int(datetime(2026,11,22,15,3,45,tzinfo=ZONE).timestamp())
    sample=enrich({'timestamp':stamp,'deviceClock':'2026-11-22T15:03:45','values':{},'raw':{'0x6000':regs}})
    assert today_energy(sample,stamp)['value']==12.34
    next_day=int(datetime(2026,11,23,0,0,tzinfo=ZONE).timestamp())
    assert today_energy(sample,next_day)['value'] is None
    sample['deviceClock']='2026-11-21T15:03:45'
    assert today_energy(sample,stamp)['value'] is None
    sample['deviceClock']='2026-11-22T15:03:45'
    sample['values']['daily_energy_kwh']=None
    assert today_energy(sample,stamp)['value'] is None
    sample['values']['daily_energy_kwh']=0
    assert today_energy(sample,stamp)['value']==0
    regs[0x0A:0x0C]=[65535,65535]
    assert decode(regs)['daily_energy_kwh'] is None


def test_minute_cadence_and_legacy_migration(tmp_path):
    import sqlite3
    from unsua.saj import INTERVAL
    assert INTERVAL==60
    db=tmp_path/'legacy.db'
    a,_=adapter()
    sample=a.read(60)
    con=sqlite3.connect(db)
    con.execute('CREATE TABLE saj_attempts(timestamp INTEGER PRIMARY KEY, ok INTEGER NOT NULL,error TEXT)')
    con.execute('CREATE TABLE saj_samples(timestamp INTEGER PRIMARY KEY,payload TEXT NOT NULL)')
    for stamp in range(60,120,10):
        sample['timestamp']=stamp
        con.execute('INSERT INTO saj_attempts VALUES (?,1,NULL)',(stamp,))
        con.execute('INSERT INTO saj_samples VALUES (?,?)',(stamp,json.dumps(sample)))
    con.commit();con.close()
    # Web can read the pre-migration database without modifying it.
    assert dashboard(db,hours=1,now=119)['sampleCount']==6
    poll_once(a,db,120)
    assert poll_once(a,db,139)[0] is None
    poll_once(a,db,180)
    d=dashboard(db,hours=1,now=180)
    points={p['time']:p['value'] for p in d['points']}
    assert points[60]==points[120]==points[180]==1234
    con=reader(db)
    assert con.execute('SELECT interval_seconds FROM saj_attempts WHERE timestamp=60').fetchone()[0]==10
    assert con.execute('SELECT interval_seconds FROM saj_attempts WHERE timestamp=120').fetchone()[0]==60
    con.close()


def test_custom_window_and_csv_bounds(tmp_path,monkeypatch):
    from unsua.saj import window
    db=tmp_path/'saj.db';a,_=adapter()
    for stamp in (60,120,180,240):poll_once(a,db,stamp)
    d=dashboard(db,hours=3,now=300,start=120,end=180)
    assert d['sampleCount']==2
    assert d['range']=={'start':120,'end':180}
    assert d['latest']['timestamp']==240  # current cards independent of chart range
    monkeypatch.setattr('unsua.saj.time.time',lambda:300)
    csv=export_csv(db,start=120,end=180)
    assert len(csv.splitlines())==3
    for start,end in ((200,100),(0,400),(0,8*86400)):
        with pytest.raises(ValueError):window(3,300,start,end)


def test_offline_is_distinct_from_stopped_and_bad_adapter(tmp_path):
    from unsua.saj import connection
    assert connection('error',None,{'error':'No response received'})['state']=='offline'
    assert connection('error',None,{'error':'No se pudo abrir el adaptador'})['state']=='error'
    assert connection('stopped',None,None)['state']=='collector_stopped'
    assert connection('no_attempts',None,None)['state']=='unknown'
    a,c=adapter();db=tmp_path/'saj.db'
    poll_once(a,db,60)
    assert dashboard(db,now=60)['connection']['state']=='online'
    c.connect.return_value=False;poll_once(a,db,120)
    assert dashboard(db,now=120)['connection']['state']=='error'
    assert dashboard(db,now=400)['connection']['state']=='collector_stopped'


def test_comparison_series_share_the_time_grid(tmp_path):
    db = tmp_path/'saj.db'
    a, c = adapter()
    assert poll_once(a, db, 60)[0]
    c.connect.return_value = False
    assert poll_once(a, db, 120)[0] is None
    c.connect.return_value = True
    assert poll_once(a, db, 180)[0]
    data = dashboard(db, hours=1, now=180, compare=['heatsink_temperature_c', 'ac_power_w', 'heatsink_temperature_c'])
    assert list(data['comparison']) == ['heatsink_temperature_c']
    extra = data['comparison']['heatsink_temperature_c']
    assert [p['time'] for p in extra] == [p['time'] for p in data['points']]
    values = {p['time']: p['value'] for p in extra}
    assert values[120] is None and values[60] is not None and values[60] == values[180]
    with pytest.raises(ValueError):
        dashboard(db, compare=['bogus'])
    with pytest.raises(ValueError):
        dashboard(db, compare=['pv1_power_w', 'pv2_power_w', 'l1_voltage_v', 'l2_voltage_v'])


def test_tcp_capture_persists_with_serial_history_without_opening_usb(tmp_path, monkeypatch):
    import inspect
    import pymodbus.client
    from unsua.agent_tools import MonitoringTools
    db=tmp_path/'mixed.db'
    a,_=adapter()
    assert poll_once(a,db,60)[0]['source']=='saj_rs485'
    config=tmp_path/'connection.json'
    config.write_text(json.dumps({'transport':'tcp','host':'192.0.2.20','tcp_port':502}))
    monkeypatch.setenv('UNSUA_SAJ_CONFIG',str(config))
    original=pymodbus.client.ModbusTcpClient
    _,client=adapter()
    captured={}
    def tcp_factory(*args,**kwargs):
        inspect.signature(original).bind(*args,**kwargs)
        captured.update(host=args[0],**kwargs)
        return client
    serial=Mock(side_effect=AssertionError('TCP must never open the RS485 adapter'))
    monkeypatch.setattr(pymodbus.client,'ModbusTcpClient',tcp_factory)
    monkeypatch.setattr(pymodbus.client,'ModbusSerialClient',serial)
    tcp=SajAdapter()
    sample,error=poll_once(tcp,db,120)
    assert error is None
    assert sample['source']=='saj_modbus_tcp' and sample['transport']=='tcp'
    assert captured==dict(host='192.0.2.20',port=502,timeout=4,retries=0)
    data=dashboard(db,now=120)
    assert data['source']=='saj_modbus_tcp' and data['sampleCount']==2
    assert data['latest']['device']['serial']==SERIAL
    monkeypatch.setattr('unsua.saj.time.time',lambda:180)
    exported=export_csv(db,hours=1)
    assert 'saj_rs485' in exported and 'saj_modbus_tcp' in exported
    tools=MonitoringTools(path=db,now=datetime.fromtimestamp(120,ZONE))
    assert tools.get_current_status()['source']=='saj_modbus_tcp'
    assert 'SEC-C' in tools.get_system_info()['connection']
    client.connect.return_value=False
    assert poll_once(tcp,db,180)[0] is None
    assert dashboard(db,now=180)['latest']['timestamp']==120
    serial.assert_not_called()


@pytest.mark.parametrize('settings', [[], {'transprot':'tcp'}, {'host':'192.0.2.20'}, {'transport':'auto'}, {'transport':'tcp'},
    {'transport':'tcp','host':'http://host'}, {'transport':'tcp','host':'x','tcp_port':0},
    {'transport':'tcp','host':'x','tcp_port':True}, {'transport':'tcp','host':'x','tcp_port':'bad'}])
def test_bad_tcp_configuration_fails_closed(tmp_path,monkeypatch,settings):
    config=tmp_path/'connection.json';config.write_text(json.dumps(settings))
    monkeypatch.setenv('UNSUA_SAJ_CONFIG',str(config))
    with pytest.raises(AcquisitionError): SajAdapter()


def test_bad_connection_json_fails_closed(tmp_path,monkeypatch):
    config=tmp_path/'connection.json';config.write_text('{')
    monkeypatch.setenv('UNSUA_SAJ_CONFIG',str(config))
    with pytest.raises(AcquisitionError):SajAdapter()


def test_reading_in_progress_does_not_blank_the_last_bucket(tmp_path):
    db=tmp_path/'saj.db';a,_=adapter()
    # 24 h and 7 d views use 180 s and 1020 s buckets; the next minute falls in
    # the same bucket as the last reading, which holds valid samples.
    last=1764000000
    for stamp in range(last-1800,last+60,60):poll_once(a,db,stamp)
    for hours,width in ((3,60),(24,180),(168,1020)):
        # 3 s after the minute the next capture is still running: not a gap yet.
        d=dashboard(db,hours=hours,now=last+63)
        assert d['bucketSeconds']==width
        assert {p['time']:p['value'] for p in d['points']}[last//width*width]==1234
        # Once a full interval has passed without it, the reading is missing.
        late={p['time']:p['value'] for p in dashboard(db,hours=hours,now=last+125)['points']}
        assert late[(last+60)//width*width] is None


def test_stored_frame_that_no_longer_validates_is_a_missing_sample(tmp_path,monkeypatch):
    import json, sqlite3
    from unsua.agent_tools import MonitoringTools
    from datetime import datetime
    db=tmp_path/'saj.db';a,_=adapter()
    for stamp in (60,120,180):poll_once(a,db,stamp)
    with sqlite3.connect(db) as con:
        payload=json.loads(con.execute('SELECT payload FROM saj_samples WHERE timestamp=120').fetchone()[0])
        payload['raw']['0x6000'][0x13]=9  # status the current decoder rejects
        con.execute('UPDATE saj_samples SET payload=? WHERE timestamp=120',(json.dumps(payload),))
        con.execute("UPDATE saj_samples SET payload='{' WHERE timestamp=180")
    d=dashboard(db,hours=1,now=180)
    points={p['time']:p['value'] for p in d['points']}
    assert points[60]==1234 and points[120] is None and points[180] is None
    assert d['latest'] is None and d['todayEnergy']['value'] is None
    monkeypatch.setattr('unsua.saj.time.time',lambda:180)
    assert len(export_csv(db,hours=1).splitlines())==2
    tools=MonitoringTools(path=db,now=datetime.fromtimestamp(181,ZONE))
    assert tools.get_history('power_w',resolution='raw')['sample_count']==1
