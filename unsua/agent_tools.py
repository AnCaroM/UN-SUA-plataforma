"""Bounded read-only queries of actual SAJ samples; no device access."""
from datetime import datetime, timedelta
from pathlib import Path
from .storage import stored_sample
from .saj import DB, ZONE, INTERVAL, CATALOG, CUMULATIVE, dashboard, enrich, reader
from .demand import CATALOG as METER_CATALOG, FIELD_KEYS as METER_KEYS, available as meter_available, enrich as enrich_meter, SOURCE as METER_SOURCE

VARIABLES = {f['key']:f['unit'] for f in [*CATALOG,*METER_CATALOG]}
ALIASES = {'power_w':'ac_power_w', 'temperature_c':'heatsink_temperature_c'}

# Severidad del detector -> (nombre, plural) como en el panel.
NIVELES={'alert':('alerta','alertas'),'warning':('aviso','avisos'),'info':('informativo','informativos')}
NIVEL_ID={v[0]:k for k,v in NIVELES.items()}
SEMANA=('lunes','martes','miércoles','jueves','viernes','sábado','domingo')

class MonitoringTools:
    def __init__(self, source='saj', days=1, path=DB, now=None, medidor_path=None, facturas_path=None):
        if source != 'saj' or days not in (1,7,30):
            raise ValueError('Fuente o periodo inválidos')
        self.source,self.days,self.path=source,days,Path(path)
        self.medidor_path=medidor_path
        self.facturas_path=facturas_path
        self.now=now or datetime.now(ZONE)
        self.end=int(self.now.timestamp())+1
        self.start=self.end-days*86400

    def bounds(self,start='',end=''):
        def parse(v,default):
            if not v: return default
            d=datetime.fromisoformat(v.replace('Z','+00:00'))
            return int((d if d.tzinfo else d.replace(tzinfo=ZONE)).timestamp())
        a,b=parse(start,self.start),parse(end,self.end)
        if a>=b or b-a>30*86400 or b>self.end or a<self.end-365*86400:
            raise ValueError('Inicio < fin, máximo 30 días por consulta y sin fechas futuras')
        return a,b

    def period(self,a,b):
        return {'source':'saj_modbus','start':datetime.fromtimestamp(a,ZONE).isoformat(),'end_exclusive':datetime.fromtimestamp(b,ZONE).isoformat(),'timezone':'America/Bogota'}

    def samples(self,a,b,variable=None):
        if not self.path.exists(): return []
        con=reader(self.path)
        try:
            meter=variable in METER_KEYS
            if meter and not meter_available(con):return []
            table='saj_meter_samples' if meter else 'saj_samples'
            decode_sample=enrich_meter if meter else enrich
            rows=(stored_sample(payload,decode_sample) for _,payload in con.execute(f'SELECT timestamp,payload FROM {table} WHERE timestamp>=? AND timestamp<? ORDER BY timestamp',(a,b)))
            return [s for s in rows if s is not None]
        finally: con.close()

    def get_current_status(self):
        data=dashboard(self.path,now=int(self.now.timestamp()))
        latest=data['latest']
        return {'source':data['source'],'empty':latest is None,'collector':data['state'],'today_energy':data['todayEnergy'],
                'timestamp':latest['timestamp'] if latest else None,'values':latest['values'] if latest else {},
                'stale':data['state']!='active','units':VARIABLES,
                'demand':{'state':data['demand']['state'],'latest':data['demand']['latest'],'units':{f['key']:f['unit'] for f in METER_CATALOG},'method':'generación + importación − exportación; intercambio neto de las fases'}}

    def get_history(self,variable='power_w',start='',end='',resolution='5min'):
        variable=ALIASES.get(variable,variable)
        if variable not in VARIABLES or resolution not in ('raw','5min','day'):
            raise ValueError('Variable o resolución inválidas')
        a,b=self.bounds(start,end)
        rows=self.samples(a,b,variable)
        values=[(s['timestamp'],s['values'].get(variable)) for s in rows if s['values'].get(variable) is not None]
        points=values
        if resolution!='raw':
            buckets={}
            for t,v in values:
                key=t//300*300 if resolution=='5min' else datetime.fromtimestamp(t,ZONE).date().isoformat()
                buckets.setdefault(key,[]).append(v)
            # A daily counter is never averaged or integrated as power.
            points=[(t,vs[-1] if variable in CUMULATIVE else sum(vs)/len(vs)) for t,vs in buckets.items()]
        nums=[v for _,v in values]
        return {**self.period(a,b),'source':METER_SOURCE if variable in METER_KEYS else 'saj_modbus','variable':variable,'unit':VARIABLES[variable],'empty':not values,'sample_count':len(values),
                'summary':({'distinct_codes':sorted(set(nums))[:50]} if VARIABLES[variable]=='código' else {'min':min(nums),'max':max(nums),'mean':sum(nums)/len(nums)}) if nums else None,
                'truncated':len(points)>500,'points':[{'time':t,'value':round(v,6)} for t,v in points[-500:]]}

    def get_energy(self,start='',end='',grouping='day'):
        if grouping not in ('day','week','month'): raise ValueError('Agrupación inválida')
        if not start: start=self.now.replace(hour=0,minute=0,second=0,microsecond=0).isoformat()
        a,b=self.bounds(start,end)
        if datetime.fromtimestamp(a,ZONE).time().isoformat()!='00:00:00':
            return {**self.period(a,b),'available':False,'total':None,'reason':'El contador diario no permite calcular energía exacta para rangos que empiezan a mitad de un día'}
        daily={}
        for sample in self.samples(a,b):
            day=datetime.fromtimestamp(sample['timestamp'],ZONE).date().isoformat()
            value=sample['values'].get('daily_energy_kwh')
            if value is not None and (sample.get('deviceClock') or '')[:10]==day:
                daily[day]={'period':day,'energy':value,'last_sample':sample['timestamp']}
        groups={}
        for day,row in daily.items():
            d=datetime.fromisoformat(day)
            key=day if grouping=='day' else day[:7] if grouping=='month' else (d-timedelta(days=d.weekday())).date().isoformat()
            groups[key]=groups.get(key,0)+row['energy']
        return {**self.period(a,b),'available':True,'empty':not daily,'unit':'kWh','grouping':grouping,
                'method':'Último contador diario reportado de cada fecha; días incompletos no se extrapolan',
                'total':round(sum(groups.values()),4) if daily else None,
                'periods':[{'period':k,'energy':round(v,4)} for k,v in groups.items()], 'daily_evidence':list(daily.values())}

    def compare_periods(self,variable,start_a,end_a,start_b,end_b):
        variable=ALIASES.get(variable,variable)
        if variable not in (*VARIABLES,'energy'): raise ValueError('Variable inválida')
        rows=[]
        for a,b in [(start_a,end_a),(start_b,end_b)]:
            d=self.get_energy(a,b) if variable=='energy' else self.get_history(variable,a,b)
            rows.append({'start':d['start'],'end_exclusive':d['end_exclusive'],'value':d.get('total') if variable=='energy' else (d.get('summary') or {}).get('mean')})
        a,b=[r['value'] for r in rows]
        return {'source':METER_SOURCE if variable in METER_KEYS else 'saj_modbus','variable':variable,'period_a':rows[0],'period_b':rows[1],
                'unit':'kWh' if variable=='energy' else VARIABLES[variable],
                'difference_b_minus_a':None if a is None or b is None else b-a,
                'percent_change':None if a in (None,0) or b is None else (b-a)/a*100}

    def get_anomalies(self,start='',end='',min_severity='informativo'):
        from .anomalias import detectar
        a,b=self.bounds(start,end)
        r=detectar(self.path,a,b,NIVEL_ID.get(min_severity,min_severity),now=int(self.now.timestamp()))
        if not r['available']:
            return {**self.period(a,b),'available':False,'reason':r.get('reason'),'count':0,'events':[]}
        # Versión compacta para el modelo: sin listas de episodios ni marcas de tiempo duplicadas.
        # Severidades y estados en las mismas palabras del panel, para que el modelo no repita los ids en inglés.
        campos=('titulo','detalle','inicio_iso','fin_iso','minutos','en_curso','fuente','base','regla')
        return {**self.period(a,b),'available':True,'count':r['count'],
                'counts':{NIVELES[k][1]:r['counts'][k] for k in ('alert','warning','info')},
                'events':[{'severidad':NIVELES[e['severidad']][0],**{k:e[k] for k in campos}} for e in r['events'][:30]],'events_truncated':r['count']>30,
                'rules':[{**{k:x[k] for k in ('nombre','motivo','base','criterio')},'estado':x['estado'].replace('_',' ')} for x in r['reglas']]}

    def estimate_bill(self,reading_date=''):
        from .estimacion import estimar
        return estimar(self.medidor_path,self.path,now=int(self.now.timestamp()),fecha_lectura=reading_date or None)

    def get_bills(self,start_month='',end_month=''):
        """Facturas de EBSA registradas, solo cifras y fechas: sin nombre, dirección, cuenta ni documento."""
        from . import facturas
        def mes(v,nombre):
            if not v: return None
            try: return datetime.strptime(v[:7],'%Y-%m').strftime('%Y-%m')
            except ValueError: raise ValueError(f'{nombre} debe ser AAAA-MM')
        a,b=mes(start_month,'start_month'),mes(end_month,'end_month')
        ruta=Path(self.facturas_path or facturas.DB)
        todas=facturas.overview(ruta)['facturas'] if ruta.exists() else []
        if not todas:
            return {'available':False,'reason':'No hay facturas de EBSA registradas en el módulo Facturas.'}
        def suma(lineas,filtro=lambda c:True):
            v=[l['valor'] for l in lineas or [] if l.get('valor') is not None and filtro(l.get('concepto') or '')]
            return sum(v) if v else None
        filas=[]
        for f in sorted(todas,key=lambda f:f['datos']['desde']):
            d=f['datos']
            if (a and d['mes']<a) or (b and d['mes']>b): continue
            act,liq,cu,meta,com=(d.get(k) or {} for k in ('activa','liquidacion','cu','meta','comercial'))
            detalle=d.get('detalle') or []
            conocidos=('valor factura','contribuc','ajuste decena','penaliz')
            dias=(datetime.fromisoformat(d['hasta'])-datetime.fromisoformat(d['desde'])).days
            consumo=facturas.consumption(d)
            filas.append({'mes':d['mes'],'desde':d['desde'],'hasta':d['hasta'],'dias':dias,
                'lectura_anterior_kwh':act.get('anterior'),'lectura_actual_kwh':act.get('actual'),'consumo_kwh':consumo,
                'consumo_kwh_dia':round(consumo/dias,1) if consumo and dias else None,
                'tarifa_kwh':liq.get('valorUnitario'),'componentes_tarifa':{k:cu.get(k) for k in ('g','t','d','cv','pr','r','cf') if cu.get(k) is not None} or None,
                'valor_energia':liq.get('valorVenta'),'contribucion':liq.get('subsidioContribucion'),'contribucion_porcentaje':liq.get('porcentaje'),
                'penalizacion':suma(detalle,lambda c:'penaliz' in c.lower()),'ajuste_decena':suma(detalle,lambda c:'ajuste decena' in c.lower()),
                'otros_cargos':[{'concepto':l['concepto'],'valor':l['valor']} for l in detalle if not any(k in (l.get('concepto') or '').lower() for k in conocidos)] or None,
                'alumbrado_y_externos':suma(d.get('externos')),'cartera':suma(d.get('cartera')),
                'total_periodo':d.get('totalPeriodo'),'total_pagar':d.get('totalPagar'),
                'pago_oportuno':d.get('pagoOportuno'),'suspension':d.get('suspension'),
                'ultimo_pago_anterior':com.get('ultimoPago'),'fecha_ultimo_pago':com.get('fechaUltimoPago'),
                'meta_consumo_kwh':meta.get('metaKwh'),'kwh_penalizados':meta.get('kwhPenalizados'),
                'promedio_ebsa_kwh':(d.get('historico') or {}).get('promedio'),'tiene_original':bool(f['archivos'])})
        if not filas:
            return {'available':False,'reason':f'No hay facturas registradas entre {a or "el inicio"} y {b or "hoy"}.','meses_registrados':sorted(f['datos']['mes'] for f in todas)}
        meses=[r['mes'] for r in filas]
        faltan,cur=[],datetime.strptime(meses[0],'%Y-%m')
        while cur.strftime('%Y-%m')<meses[-1]:
            if cur.strftime('%Y-%m') not in meses: faltan.append(cur.strftime('%Y-%m'))
            cur=(cur.replace(day=28)+timedelta(days=4)).replace(day=1)
        tot=lambda k:sum(r[k] for r in filas if r[k] is not None)
        tarifas=[r for r in filas if r['tarifa_kwh'] is not None]
        consumos=[r for r in filas if r['consumo_kwh'] is not None]
        return {'available':True,'source':'Facturas de EBSA registradas a mano en UN-SUA (módulo Facturas)','count':len(filas),
                'meses':meses,'meses_faltantes_en_el_rango':faltan,'facturas':filas,
                'resumen':{'total_pagado':tot('total_pagar'),'consumo_total_kwh':tot('consumo_kwh'),
                           'consumo_promedio_kwh':round(tot('consumo_kwh')/len(consumos)) if consumos else None,
                           'tarifa_min':min(tarifas,key=lambda r:r['tarifa_kwh'],default={}).get('tarifa_kwh'),'mes_tarifa_min':min(tarifas,key=lambda r:r['tarifa_kwh'],default={}).get('mes'),
                           'tarifa_max':max(tarifas,key=lambda r:r['tarifa_kwh'],default={}).get('tarifa_kwh'),'mes_tarifa_max':max(tarifas,key=lambda r:r['tarifa_kwh'],default={}).get('mes'),
                           'mes_mayor_consumo':max(consumos,key=lambda r:r['consumo_kwh'],default={}).get('mes'),'mes_menor_consumo':min(consumos,key=lambda r:r['consumo_kwh'],default={}).get('mes'),
                           'mes_mayor_total':max(filas,key=lambda r:r['total_pagar'] or 0)['mes']},
                'nota':'Copiadas a mano del papel. Los totales y promedios ya están calculados: úsalos tal cual. Los meses faltantes no están registrados; no los estimes.'}

    def get_meter_readings(self,start_date='',end_date=''):
        """Lecturas físicas del medidor de EBSA y su comparación con lo que midió el SEC-C. Sin serie ni notas."""
        from . import medidor
        from .estimacion import COBERTURA
        def dia(v,nombre):
            if not v: return None
            try: return datetime.strptime(v[:10],'%Y-%m-%d').date()
            except ValueError: raise ValueError(f'{nombre} debe ser AAAA-MM-DD')
        a,b=dia(start_date,'start_date'),dia(end_date,'end_date')
        if a and b and a>b: raise ValueError('start_date debe ser anterior o igual a end_date')
        ruta=Path(self.medidor_path or medidor.DB)
        if not ruta.exists():
            return {'available':False,'reason':'No hay lecturas registradas en Medidor › Lecturas.'}
        o=medidor.overview(ruta,self.path,now=int(self.now.timestamp()))
        m=o['medidor']
        todas=o['lecturas']
        if not m or not todas:
            return {'available':False,'reason':'No hay lecturas registradas en Medidor › Lecturas.'}
        fecha=lambda t:datetime.fromtimestamp(t,ZONE).strftime('%Y-%m-%dT%H:%M')
        r1=lambda v,d=1:None if v is None else round(v,d)
        tipos={m['id']:m['tipo'] for m in o['medidores']}
        def comparar(l):
            c=l['comparacion']
            if not c: return None
            s,dias=c['medido'],(l['timestamp']-c['desde'])/86400
            imp,exp=s.get('importKwh'),s.get('exportKwh')
            out={'desde':fecha(c['desde']),'dias':round(dias,1),'avance_kwh':r1(c['avanceImportacion']),
                 'avance_kwh_dia':r1(c['avanceImportacion']/dias) if dias>0 else None,
                 'sec_c':{'importado_kwh':r1(imp),'exportado_kwh':r1(exp),'generado_kwh':r1(s.get('generationKwh')),
                          'autoconsumo_kwh':r1(s.get('selfKwh')),'demanda_kwh':r1(s.get('demandKwh')),
                          'cobertura_pct':None if s.get('coverage') is None else round(s['coverage']*100,1),'completo':s['complete']}}
            if c['avanceExportacion'] is not None: out['avance_exportacion_kwh']=r1(c['avanceExportacion'])
            if imp is not None and (not s['complete'] or (s.get('coverage') or 0)<COBERTURA):
                out['comparacion']=f"no concluyente: el SEC-C midió {round((s.get('coverage') or 0)*100)} % del tiempo entre las dos lecturas"
            elif imp is not None and tipos.get(l['medidor_id'])=='convencional' and l['medidor_id']==m['id']:
                neto=imp-(exp or 0)
                esperado={'retrocede':neto,'se_detiene':imp}.get(m['exportacion'])
                if esperado is not None:
                    out['esperado_segun_sec_c_kwh']=r1(esperado)
                    out['diferencia_kwh']=r1(c['avanceImportacion']-esperado)
                else:
                    out['si_no_descuenta_exportacion_kwh']=r1(imp)
                    out['si_retrocede_kwh']=r1(neto)
            return out
        filas=[]
        for l in todas:
            d=datetime.fromtimestamp(l['timestamp'],ZONE).date()
            if (a and d<a) or (b and d>b): continue
            filas.append({'fecha':fecha(l['timestamp']),'lectura_kwh':l['importacion_kwh'],
                          **({'exportacion_kwh':l['exportacion_kwh']} if l['exportacion_kwh'] is not None else {}),
                          'medidor_actual':l['medidor_id']==m['id'],'desde_la_anterior':comparar(l)})
        if not filas:
            return {'available':False,'reason':f'No hay lecturas entre {a or "el inicio"} y {b or "hoy"}.',
                    'fechas_registradas':[fecha(l['timestamp']) for l in todas]}
        propias=[l for l in todas if l['medidor_id']==m['id']]
        p,u=propias[0],propias[-1]
        dias=(u['timestamp']-p['timestamp'])/86400
        resumen={'primera':fecha(p['timestamp']),'ultima':fecha(u['timestamp']),'dias':round(dias,1),
                 'avance_kwh':r1(u['importacion_kwh']-p['importacion_kwh']),
                 'promedio_kwh_dia':r1((u['importacion_kwh']-p['importacion_kwh'])/dias) if dias>0 else None,
                 'dias_desde_la_ultima':round((int(self.now.timestamp())-u['timestamp'])/86400,1)}
        f=o['facturas'][-1] if o['facturas'] else None
        if f and f.get('lectura_actual') is not None:
            resumen['ultima_factura']={'hasta':f['hasta'],'lectura_factura_kwh':f['lectura_actual'],
                                       'avance_desde_factura_kwh':r1(u['importacion_kwh']-f['lectura_actual'])}
        reg=o['registro']
        estimada=None
        if reg:
            s=reg['medido']
            cob=s.get('coverage')
            # Sin muestras suficientes del SEC-C la suma sería la lectura anterior casi sin cambios: no se da.
            ok=reg['importacion'] is not None and (cob is None or cob>=COBERTURA)
            estimada={'lectura_kwh':r1(reg['importacion']) if ok else None,'lectura_si_retrocede_kwh':r1(reg['alternativa']) if ok else None,
                      'exportacion_kwh':r1(reg['exportacion']) if ok else None,'desde':fecha(reg['desde']['timestamp']),
                      'cobertura_pct':None if cob is None else round(cob*100,1),
                      'motivo_sin_dato':None if ok else 'El SEC-C no tiene muestras suficientes desde la última lectura, o aún se están calculando.'}
            estimada={k:v for k,v in estimada.items() if v is not None}
        modos={'retrocede':'el disco gira hacia atrás cuando se exporta (confirmado)','se_detiene':'el disco se detiene cuando se exporta (confirmado)',
               'sin_confirmar':'no se ha confirmado si el disco retrocede o se detiene al exportar'}
        return {'available':True,'source':'Lecturas físicas registradas a mano en UN-SUA (Medidor › Lecturas), comparadas con el vatímetro SEC-C',
                'medidor':{'tipo':m['tipo'],'al_exportar':modos.get(m['exportacion']) if m['tipo']=='convencional' else 'registra importación y exportación por separado',
                           'marca':m['marca'],'modelo':m['modelo'],'anio':m['anio'],'constante_rev_kwh':m['constante']},
                'count':len(filas),'lecturas':filas,'resumen':resumen,'lectura_estimada_ahora':estimada,
                'nota':'El avance es lectura menos lectura anterior. sec_c es lo que midió el vatímetro entre las dos lecturas; esperado_segun_sec_c_kwh y diferencia_kwh solo salen con cobertura de 95 % o más; con menos, la comparación no es concluyente. La lectura estimada suma lo medido por el SEC-C a la última lectura física: no es una lectura.'}

    def get_consumption(self,start_date='',end_date='',grouping='day'):
        """Energía de la casa medida por el SEC-C, en kWh: por día, promedio por día de la semana o por hora del día."""
        from . import medidor
        from .estimacion import COBERTURA
        if grouping not in ('day','weekday','hour'): raise ValueError('grouping debe ser day, weekday u hour')
        def dia(v,nombre):
            try: return datetime.strptime(v[:10],'%Y-%m-%d').date()
            except ValueError: raise ValueError(f'{nombre} debe ser AAAA-MM-DD')
        hoy=self.now.date()
        b=dia(end_date,'end_date') if end_date else hoy
        a=dia(start_date,'start_date') if start_date else b-timedelta(days=29)
        if a>b: raise ValueError('start_date debe ser anterior o igual a end_date')
        if b>hoy: raise ValueError('end_date no puede ser una fecha futura')
        if (b-a).days>91: raise ValueError('Máximo 92 días por consulta')
        if not self.path.exists():
            return {'available':False,'reason':'No hay datos del vatímetro SEC-C.'}
        now=int(self.now.timestamp())
        saj=reader(self.path)
        if not meter_available(saj):
            saj.close()
            return {'available':False,'reason':'No hay datos del vatímetro SEC-C.'}
        con=medidor.connect(Path(self.medidor_path or medidor.DB))
        try:
            e=medidor.Energy(con,saj,now)
            if e.first is None: return {'available':False,'reason':'No hay datos del vatímetro SEC-C.'}
            primero=datetime.fromtimestamp(e.first,ZONE).date()
            a=max(a,primero)
            if a>b: return {'available':False,'reason':f'El vatímetro tiene datos desde {primero.isoformat()}.'}
            inicio=lambda d:int(datetime(d.year,d.month,d.day,tzinfo=ZONE).timestamp())
            kwh=lambda m,k:None if m[f'{k}Kwh'] is None else round(m[f'{k}Kwh'],2)
            def cifras(m):
                return {'demanda_kwh':kwh(m,'demand'),'importado_kwh':kwh(m,'import'),'exportado_kwh':kwh(m,'export'),
                        'generado_kwh':kwh(m,'generation'),'autoconsumo_kwh':kwh(m,'self'),
                        'cobertura_pct':None if m['coverage'] is None else round(m['coverage']*100,1)}
            def motivo(m,parcial):
                if parcial: return 'día en curso'
                if not m['complete']: return 'aún se está calculando'
                if (m['coverage'] or 0)<COBERTURA: return f"el SEC-C midió {round((m['coverage'] or 0)*100)} % del día"
                return None
            dias=[]
            d=a
            while d<=b:
                n=d+timedelta(days=1)
                parcial=inicio(n)>now
                m=e.between(inicio(d),min(inicio(n),now))
                fila={'fecha':d.isoformat(),'dia_semana':SEMANA[d.weekday()],**cifras(m),'excluido':motivo(m,parcial)}
                # Un día con pocos datos daría cifras bajas que parecen reales: se dejan vacías.
                if fila['excluido'] and not parcial:
                    fila.update({k:None for k in fila if k.endswith('_kwh')})
                dias.append(fila)
                d=n
            completos=[x for x in dias if not x['excluido']]
            base={'available':True,'source':'Vatímetro SEC-C (una muestra por minuto); demanda = generación + importación − exportación',
                  'desde':a.isoformat(),'hasta':b.isoformat(),'grouping':grouping,'dias_completos':len(completos),
                  'dias_excluidos':[{'fecha':x['fecha'],'motivo':x['excluido']} for x in dias if x['excluido']],
                  'nota':'demanda_kwh es lo que consumió la casa; importado_kwh es lo que tomó de la red (lo que registra EBSA). Solo se usan días con 95 % de cobertura o más; los demás no se completan ni se estiman.'}
            prom=lambda filas,k:round(sum(f[k] for f in filas)/len(filas),2) if filas and all(f[k] is not None for f in filas) else None
            if completos:
                base['promedio_diario_demanda_kwh']=prom(completos,'demanda_kwh')
                base['promedio_diario_importado_kwh']=prom(completos,'importado_kwh')
            if grouping=='day':
                return {**base,'dias':dias}
            if grouping=='weekday':
                filas=[]
                for i,nombre in enumerate(SEMANA):
                    g=[x for x in completos if x['dia_semana']==nombre]
                    filas.append({'dia_semana':nombre,'dias_usados':len(g),'fechas':[x['fecha'] for x in g],
                                  'demanda_promedio_kwh':prom(g,'demanda_kwh'),'importado_promedio_kwh':prom(g,'importado_kwh'),
                                  'generado_promedio_kwh':prom(g,'generado_kwh')})
                con_dato=[f for f in filas if f['demanda_promedio_kwh'] is not None]
                return {**base,'por_dia_semana':filas,
                        'mayor_demanda':max(con_dato,key=lambda f:f['demanda_promedio_kwh'])['dia_semana'] if con_dato else None,
                        'menor_demanda':min(con_dato,key=lambda f:f['demanda_promedio_kwh'])['dia_semana'] if con_dato else None,
                        'minimo_dias_por_dia_semana':min((f['dias_usados'] for f in filas),default=0)}
            horas={h:[] for h in range(24)}
            for x in completos:
                d=datetime.strptime(x['fecha'],'%Y-%m-%d')
                for h in range(24):
                    t=inicio(d)+h*3600
                    m=e.between(t,t+3600)
                    if m['complete'] and (m['coverage'] or 0)>=COBERTURA: horas[h].append(m)
            perfil=[{'hora':f'{h:02d}:00','horas_usadas':len(v),
                     'demanda_promedio_kwh':round(sum(m['demandKwh'] for m in v)/len(v),3) if v else None,
                     'importado_promedio_kwh':round(sum(m['importKwh'] for m in v)/len(v),3) if v else None,
                     'generado_promedio_kwh':round(sum(m['generationKwh'] for m in v)/len(v),3) if v else None} for h,v in horas.items()]
            con_dato=[p for p in perfil if p['demanda_promedio_kwh'] is not None]
            return {**base,'por_hora':perfil,
                    'hora_mayor_demanda':max(con_dato,key=lambda p:p['demanda_promedio_kwh'])['hora'] if con_dato else None,
                    'hora_mayor_importacion':max(con_dato,key=lambda p:p['importado_promedio_kwh'])['hora'] if con_dato else None}
        finally:
            con.close(); saj.close()

    def get_system_info(self):
        data=dashboard(self.path,now=int(self.now.timestamp()))
        return {'name':'UN-SUA','source':data['source'],'inverter':'SAJ R6-10K-T2-32-LV','sample_interval_seconds':INTERVAL,'variables':VARIABLES,'timezone':'America/Bogota','connection':'Modbus TCP mediante SEC-C, solo lectura' if data['source']=='saj_modbus_tcp' else 'RS485 de solo lectura', 'limitations':['No controla equipos','La demanda y los intercambios netos dependen del vatímetro SEC-C; sus variables se consultan en get_current_status y get_history','Sin contadores de energía importada/exportada validados; no se estiman como lecturas del contador','Los códigos de fallas no son diagnósticos eléctricos','Temperatura del disipador e interior, no temperatura del panel']}
