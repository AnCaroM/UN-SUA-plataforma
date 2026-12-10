"use client";

import { createContext, useContext, type ReactNode } from "react";
import { HISTORICO, PESOS, esPrecio, formatoPesos, modo, type Borrador, type Listas } from "./modelo";
import { dias, fecha, leerNumero, mesCorto, numero, pesos, sumarMeses } from "./tipos";

type Props = {
  b: Borrador;
  soloLectura?: boolean;
  malos?: Set<string>;
  faltan?: Set<string>;
  onCampo?: (k: string, v: string) => void;
  onHistorico?: (i: number, v: string) => void;
  onLinea?: (lista: Listas, i: number, campo: "concepto" | "valor", v: string) => void;
  onAgregar?: (lista: Listas) => void;
  onQuitar?: (lista: Listas, i: number) => void;
  totalCalculado?: number | null;
  cuadra?: { estado: "ok" | "aviso" | "pend"; texto: string };
  sello?: ReactNode;
};

const ESTRATOS = ["", "1", "2", "3", "4", "5", "6"];
const CLASES = ["", "RESIDENCIAL", "COMERCIAL", "INDUSTRIAL", "OFICIAL", "PROVISIONAL", "ESPECIAL"];
const LIQUIDACION = ["MENSUAL", "BIMESTRAL", "OTRA"];
const LECTURA = ["Toma Exitosa", "Estimada", "Otra"];

const Ctx = createContext<Props | null>(null);
function usePapel() {
  const p = useContext(Ctx) as Props;
  const v = (k: string) => p.b.campos[k] ?? "";
  const cls = (k: string, extra = "") => ["f", extra, p.b.marcas[k], p.malos?.has(k) ? "malo" : "", p.faltan?.has(k) ? "falta" : ""].filter(Boolean).join(" ");
  return { ...p, v, cls };
}

/** Un campo de la factura: editable, o texto si la factura ya está guardada. */
function F({ k, num = false, tipo = "text", texto = "", big = false, label }: { k: string; num?: boolean; tipo?: string; texto?: string; big?: boolean; label?: string }) {
  const { soloLectura, v, cls, b, malos, onCampo } = usePapel();
  if (soloLectura) {
    const raw = v(k);
    const shown = !raw ? "—" : tipo === "date" ? fecha(raw) : tipo === "month" ? mesCorto(raw).toUpperCase() : tipo === "datetime-local" ? `${fecha(raw)} ${raw.slice(11, 16)}` : esPrecio(k) ? `$ ${raw}` : raw;
    return <span className={`ro${num ? " num" : ""}${big ? " big" : ""}${raw ? "" : " vacio"}`} aria-label={label}>{shown}</span>;
  }
  const placeholder = b.marcas[k] === "prev" ? "igual que la anterior" : texto;
  const input = <input className={cls(k, `${num ? "num" : ""}${big ? " big" : ""}`)} type={tipo} value={v(k)} placeholder={placeholder} aria-label={label} aria-invalid={malos?.has(k) || undefined}
    inputMode={num ? "decimal" : undefined} onChange={e => onCampo?.(k, e.target.value)} onBlur={() => { if (PESOS.has(k) && v(k)) onCampo?.(k, formatoPesos(v(k))); }}/>;
  return esPrecio(k) ? <span className="moneda">{input}</span> : input;
}

function S({ k, opciones, label }: { k: string; opciones: string[]; label: string }) {
  const { soloLectura, v, cls, onCampo } = usePapel();
  if (soloLectura) return <span className={`ro${v(k) ? "" : " vacio"}`}>{v(k) || "—"}</span>;
  return <select className={cls(k)} value={v(k)} aria-label={label} onChange={e => onCampo?.(k, e.target.value)}>
    {(opciones.includes(v(k)) ? opciones : [v(k), ...opciones]).map(o => <option key={o} value={o}>{o || "—"}</option>)}
  </select>;
}

const C = ({ children, num = true }: { children: ReactNode; num?: boolean }) => <output className={`c${num ? " num" : ""}`}>{children}</output>;

export default function Papel(props: Props) {
  const { b, soloLectura, malos, faltan, onCampo, onHistorico, onLinea, onAgregar, onQuitar, totalCalculado, cuadra, sello } = props;
  const v = (k: string) => b.campos[k] ?? "";
  const cls = (k: string, extra = "") => ["f", extra, b.marcas[k], malos?.has(k) ? "malo" : "", faltan?.has(k) ? "falta" : ""].filter(Boolean).join(" ");
  const lect = (grupoKey: "activa" | "reactiva", campo: string, label: string) => <F k={`${grupoKey}.${campo}`} num texto={grupoKey === "reactiva" ? "–" : ""} label={`${label} ${grupoKey}`}/>;
  const n = (k: string) => { const x = leerNumero(v(k), modo(k)); return x == null || Number.isNaN(x) ? null : x; };
  const dif = n("activa.anterior") != null && n("activa.actual") != null ? ((n("activa.actual") as number) - (n("activa.anterior") as number)) * (n("activa.factor") ?? 1) : null;
  const consumo = n("activa.totalConsumo") ?? n("activa.consumoMes");
  const periodoDias = v("desde") && v("hasta") ? dias(v("desde"), v("hasta")) : null;
  const historico = b.historico.map(x => { const y = leerNumero(x); return y == null || Number.isNaN(y) ? null : y; });
  const barras = [...historico, consumo, n("historico.promedio")];
  const max = Math.max(1, ...barras.filter((x): x is number => x != null));
  const alto = (x: number | null) => x == null ? "0" : `${Math.max(4, x / max * 100)}%`;
  const mes = v("mes");

  const lista = (nombre: Listas, titulo: string) => <>
    <div className="lista-c">
      {b[nombre].map((l, i) => <div className="it" key={i} style={soloLectura ? { gridTemplateColumns: "minmax(0,1fr) 112px" } : undefined}>
        {soloLectura ? <span className="ro">{l.concepto || "—"}</span> : <input className={cls(`${nombre}.${i}.concepto`)} value={l.concepto} placeholder={nombre === "cartera" ? "Concepto de cartera" : "Concepto, como aparece"} aria-label={`${titulo}: concepto ${i + 1}`} onChange={e => onLinea?.(nombre, i, "concepto", e.target.value)}/>}
        {soloLectura ? <span className="ro num">{l.valor ? pesos(leerNumero(l.valor, "pesos")) : "—"}</span> : <span className="moneda"><input className={cls(`${nombre}.${i}.valor`, "num")} value={l.valor} inputMode="decimal" aria-label={`${titulo}: valor ${i + 1}`} aria-invalid={malos?.has(`${nombre}.${i}.valor`) || undefined}
          onChange={e => onLinea?.(nombre, i, "valor", e.target.value)} onBlur={() => l.valor && onLinea?.(nombre, i, "valor", formatoPesos(l.valor))}/></span>}
        {!soloLectura && <button className="del" type="button" aria-label={`Quitar línea ${i + 1} de ${titulo}`} onClick={() => onQuitar?.(nombre, i)}>×</button>}
      </div>)}
      {soloLectura && !b[nombre].length && <span className="ro vacio">Sin líneas</span>}
    </div>
    {!soloLectura && <button className="add" type="button" onClick={() => onAgregar?.(nombre)}>+ Añadir línea</button>}
  </>;
  const suma = (nombre: Listas) => b[nombre].reduce((s, l) => { const x = leerNumero(l.valor, "pesos"); return s + (x == null || Number.isNaN(x) ? 0 : x); }, 0);

  return <Ctx.Provider value={props}><div className="ebsa-papel">
    {sello}
    <div className="p-head">
      <div className="logo"><img src="/assets/logos/ebsa.png" alt="EBSA" width={150} height={92}/><small>Empresa de Energía de Boyacá S.A. E.S.P.</small></div>
      <div className="ids">
        <span className="lbl">Número de cuenta</span><F k="cuenta" num big texto="N° de cuenta" label="Número de cuenta"/>
        <span className="lbl m">Documento Equivalente Electrónico No.</span><F k="documento" num texto="N° de documento" label="Documento equivalente electrónico"/>
        <span className="lbl">Mes de servicio</span><F k="mes" tipo="month" label="Mes de servicio"/>
      </div>
    </div>
    <div className="linea-ap">Nota impresa sobre el impuesto de alumbrado público y el contacto · no se registra</div>
    <div className="cliente">
      <div><span className="lbl">Cliente</span><F k="cliente.nombre" texto="Nombre como aparece" label="Nombre del cliente"/><F k="cliente.direccion" texto="Dirección" label="Dirección"/><F k="cliente.municipio" texto="Municipio" label="Municipio"/></div>
      <div className="gris qr-txt" style={{ height: 92 }}>Texto del código QR · no se registra</div>
      <div className="gris qr">QR</div>
    </div>

    <div className="cab-sec" style={{ marginTop: 10 }}>Datos consumo</div>
    <div className="dc">
      <div className="barras">
        {b.historico.map((x, i) => {
          const etiqueta = mes ? mesCorto(sumarMeses(mes, i - HISTORICO)) : "—";
          return <div className="b" key={i}>
            <span className="col"><i style={{ height: alto(historico[i]) }}/></span>
            {soloLectura ? <span className="ro num">{x || "—"}</span> : <input className={cls(`historico.${i}`, "num")} value={x} inputMode="decimal" aria-label={`Consumo histórico ${etiqueta}`} onChange={e => onHistorico?.(i, e.target.value)}/>}
            <span className="mes">{etiqueta}</span>
          </div>;
        })}
        <div className="b act"><span className="col"><i style={{ height: alto(consumo) }}/></span><output className="c num" style={{ justifyContent: "center" }}>{consumo == null ? "—" : numero(consumo)}</output><span className="mes">Actual</span></div>
        <div className="b"><span className="col"><i style={{ height: alto(n("historico.promedio")) }}/></span><F k="historico.promedio" num label="Promedio impreso del histórico"/><span className="mes">Promedio</span></div>
      </div>
      <div className="per">
        <div className="row"><span>Periodo Servicio Desde:</span><F k="desde" tipo="date" label="Periodo desde"/></div>
        <div className="row"><span className="der">Hasta:</span><F k="hasta" tipo="date" label="Periodo hasta"/></div>
        <div className="row"><span>Tipo Liquidación:</span><S k="tipoLiquidacion" opciones={LIQUIDACION} label="Tipo de liquidación"/></div>
        <div className="row"><span>Tipo Lectura:</span><S k="tipoLectura" opciones={LECTURA} label="Tipo de lectura"/></div>
        <div className="row"><span>Fecha de generación:</span><F k="generacion" tipo="datetime-local" label="Fecha de generación"/></div>
        <div className="row"><span>Días del periodo:</span><C>{periodoDias == null ? "—" : `${periodoDias} días`}</C></div>
      </div>
    </div>

    <div className="lt">
      <div className="lect">
        <span/><span className="h">Activa</span><span className="h">Reactiva</span>
        <span>Lectura Anterior</span>{lect("activa", "anterior", "Lectura anterior")}{lect("reactiva", "anterior", "Lectura anterior")}
        <span>Lectura Actual</span>{lect("activa", "actual", "Lectura actual")}{lect("reactiva", "actual", "Lectura actual")}
        <span>Factor Mult.</span>{lect("activa", "factor", "Factor multiplicador")}{lect("reactiva", "factor", "Factor multiplicador")}
        <span>Consumo Mes</span>{lect("activa", "consumoMes", "Consumo del mes")}{lect("reactiva", "consumoMes", "Consumo del mes")}
        <span>Prefacturado</span>{lect("activa", "prefacturado", "Prefacturado")}{lect("reactiva", "prefacturado", "Prefacturado")}
        <span>Total Consumo</span>{lect("activa", "totalConsumo", "Total consumo")}{lect("reactiva", "totalConsumo", "Total consumo")}
        {!soloLectura && <><span style={{ color: "var(--ebsa-sub)" }}>(actual − anterior) × factor</span><C>{dif == null ? "—" : numero(dif, Number.isInteger(dif) ? 0 : 2)}</C><span/></>}
      </div>
      <div>
        <div className="cab-sec">Datos técnicos</div>
        <div className="tec">
          <label className="k">Nivel Tensión:<F k="tecnicos.nivelTension"/></label><label className="k">Carga (W):<F k="tecnicos.carga" num/></label>
          <label className="k">Circuito - Nodo:<F k="tecnicos.circuito"/></label><label className="k">Ruta:<F k="tecnicos.ruta"/></label>
          <label className="k">Grupo:<F k="tecnicos.grupo"/></label><label className="k">Med. Activa:<F k="tecnicos.medidorActiva" texto="N° medidor"/></label>
          <label className="k">Estrato:<S k="tecnicos.estrato" opciones={ESTRATOS} label="Estrato"/></label><label className="k">Med. Reactiva:<F k="tecnicos.medidorReactiva"/></label>
          <label className="k">Clase Servicio:<S k="tecnicos.claseServicio" opciones={CLASES} label="Clase de servicio"/></label><span/>
          <label className="k">Propiedad Activos:<F k="tecnicos.propiedadActivos"/></label><label className="k">IUA:<F k="tecnicos.iua"/></label>
        </div>
      </div>
    </div>

    <table className="tabla">
      <thead><tr><th>Tipo</th><th>Consumo<br/>Kwh</th><th>Periodo</th><th>Valor<br/>Unitario</th><th>Kwh<br/>Subsidiados</th><th>% Subsidio /<br/>Contribución</th><th>Valor<br/>Venta</th><th>Subsidio<br/>Contribución</th></tr></thead>
      <tbody><tr>
        <td data-l="Tipo">ACTIVA</td>
        <td data-l="Consumo kWh"><C>{consumo == null ? "—" : numero(consumo)}</C></td>
        <td data-l="Periodo"><C>{mes ? `${mes.slice(5)}/${mes.slice(0, 4)}` : "—"}</C></td>
        <td data-l="Valor unitario"><F k="liquidacion.valorUnitario" num label="Valor unitario"/></td>
        <td data-l="kWh subsidiados"><F k="liquidacion.kwhSubsidiados" num label="kWh subsidiados"/></td>
        <td data-l="% Subsidio / contribución"><F k="liquidacion.porcentaje" num label="Porcentaje de subsidio o contribución"/></td>
        <td data-l="Valor venta"><F k="liquidacion.valorVenta" num label="Valor venta"/></td>
        <td data-l="Subsidio / contribución"><F k="liquidacion.subsidioContribucion" num label="Subsidio o contribución"/></td>
      </tr></tbody>
    </table>

    <div className="ic">
      <div className="gris" style={{ border: 0, borderRadius: 0, minHeight: 96 }}>Información de interés · texto de EBSA, no se registra</div>
      <div className="cu">
        {([["g", "G"], ["t", "T"], ["d", "D"], ["cv", "CV"], ["pr", "PR"], ["r", "R"], ["cf", "CF"]] as const).map(([k, l]) => <label key={k}>{l}:<F k={`cu.${k}`} num label={`Componente ${l}`}/></label>)}
        <label style={{ gridColumn: "span 2" }}>CU:<F k="cu.cu" num label="Costo unitario"/></label>
        <label className="full">Costo Diario:<F k="cu.costoDiario" num label="Costo diario"/></label>
      </div>
    </div>

    <div className="tres">
      <div><h5>Indicadores de calidad <span style={{ fontWeight: 500, textTransform: "none" }}>· opcional</span></h5>
        <div className="ind" style={{ marginTop: 4 }}>
          {["Mes", "Diu", "Dium", "Diug", "Fiu", "Fium", "Fiug"].map(x => <span key={x}>{x}</span>)}
          {["mes", "diu", "dium", "diug", "fiu", "fium", "fiug"].map(x => <F key={x} k={`calidad.${x}`} num label={`Indicador ${x.toUpperCase()}`}/>)}
        </div>
      </div>
      <div><div className="cab-caja">Información FOES</div><div className="kv"><span>Consumo:</span><F k="foes.consumo" num texto="–"/><span>V/unitario:</span><F k="foes.valorUnitario" num texto="–"/><span>Total $:</span><F k="foes.total" num texto="–"/></div></div>
      <div><div className="cab-caja">Información comercial</div><div className="kv"><span>Financiación:</span><F k="comercial.financiacion" num texto="–"/><span>Cuotas Ptes:</span><F k="comercial.cuotas" num texto="–"/><span>Último Pago:</span><F k="comercial.ultimoPago" num label="Último pago"/><span>Fecha:</span><F k="comercial.fechaUltimoPago" tipo="date" label="Fecha del último pago"/></div></div>
    </div>

    <div className="det">
      <div><div className="cab-caja">Detalle de la factura</div>{lista("detalle", "Detalle de la factura")}</div>
      <div>
        <div className="cab-caja">Gestión cartera EBSA</div>{lista("cartera", "Gestión cartera")}
        <div className="sum"><span>Total Gestión Cartera</span><C>{pesos(suma("cartera"))}</C></div>
        <div className="cab-caja" style={{ marginTop: 10 }}>Conceptos externos</div>{lista("externos", "Conceptos externos")}
      </div>
    </div>

    <div className="totales">
      <div className="tot-p">
        <span className="big">Total periodo</span><F k="totalPeriodo" num label="Total periodo"/>
        {!soloLectura && <><span style={{ color: "var(--ebsa-sub)" }}>Suma del detalle</span><C>{pesos(suma("detalle"))}</C></>}
        <span>Total base IVA</span><F k="baseIva" num label="Total base IVA"/>
        <span>IVA</span><F k="iva" num label="IVA"/>
      </div>
      <div className="tot-p" style={{ alignSelf: "end" }}><span className="big">Total externos</span><C>{pesos(suma("externos"))}</C></div>
    </div>

    <div className="pago">
      <label><span className="lbl">Pago Oportuno</span><F k="pagoOportuno" tipo="date" label="Pago oportuno"/></label>
      <label><span className="lbl">*Suspensión:</span><F k="suspension" tipo="date" label="Suspensión"/></label>
      <label className="totbox"><span className="lbl">Total a Pagar</span><F k="totalPagar" num label="Total a pagar"/></label>
    </div>
    {cuadra && <div className="cuadra"><span>Periodo + cartera + externos =</span><C>{pesos(totalCalculado)}</C><output className="estado" data-s={cuadra.estado}>{cuadra.texto}</output></div>}

    <div className="meta">
      <h6>Meta de consumo · programa de uso eficiente</h6>
      <div className="g"><label>Meta mensual (kWh):<F k="meta.metaKwh" num/></label><label>Consumo del mes:<C>{n("activa.consumoMes") == null ? "—" : `${numero(n("activa.consumoMes"))} kWh`}</C></label><label>kWh penalizados:<F k="meta.kwhPenalizados" num/></label></div>
    </div>
    <div className="gris" style={{ marginTop: 8, height: 40 }}>Avisos legales y del programa de ahorro · no se registran</div>
    {(!soloLectura || v("nota")) && <label className="nota-f"><span className="lbl">Nota de UN-SUA <span style={{ fontWeight: 500, textTransform: "none" }}>· opcional, no está en la factura</span></span>
      {soloLectura ? <span className="ro">{v("nota")}</span> : <textarea className="f" value={v("nota")} maxLength={2000} placeholder="Por ejemplo: EBSA cambió el medidor este mes." onChange={e => onCampo?.("nota", e.target.value)}/>}</label>}

    <div className="cupon">
      <img src="/assets/logos/ebsa.png" alt="" width={120} height={74}/>
      <div className="datos">
        <span className="lbl">Número de cuenta</span><output>{v("cuenta") || "—"}</output>
        <span className="lbl">Documento Equivalente Electrónico No.</span><output>{v("documento") || "—"}</output>
        <span className="lbl">Fecha Vencimiento</span><output>{v("pagoOportuno") ? fecha(v("pagoOportuno")).toUpperCase() : "—"}</output>
        <span className="lbl">Total a pagar</span><output className="big">{n("totalPagar") == null ? "—" : pesos(n("totalPagar"))}</output>
      </div>
      <div className="gris bar">Códigos de barras · no se registran</div>
    </div>
    <div className="pie-papel"><span>Registro de UN-SUA hecho a partir de la factura. No es un documento de EBSA y no sirve para pagar.</span>{!soloLectura && <span>El cupón repite datos de arriba: no se escriben dos veces.</span>}</div>
  </div></Ctx.Provider>;
}

