"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Alert, Badge, Button, Hint, Input, Label } from "@/ui";
import { RiCheckLine, RiComputerLine, RiDeleteBinLine, RiErrorWarningLine, RiImageLine, RiMoonLine, RiRestartLine, RiSunLine, RiUpload2Line } from "@remixicon/react";
import { DEFAULT_BRANDING, LOGO_MAX_BYTES, LOGO_OPTIONS, LOGO_SLOTS, TEXT_LIMITS, type Branding, type LogoChoice, type LogoSlot } from "../../lib/branding-options.mjs";
import type { Tema } from "../../lib/theme";
import { useTheme } from "./theme";

type Draft = Pick<Branding, "logo" | "subtitulo" | "etiqueta" | "institucion">;
type PendingFiles = Partial<Record<LogoSlot, File | null>>;
const toDraft = ({ logo, subtitulo, etiqueta, institucion }: Branding): Draft => ({ logo, subtitulo, etiqueta, institucion });
const sameDraft = (a: Draft, b: Draft) => a.logo === b.logo && a.subtitulo === b.subtitulo && a.etiqueta === b.etiqueta && a.institucion === b.institucion;
const island = (slot: LogoSlot) => slot === "claro" ? "light" : "dark";
const logoImg = "h-[46px] w-auto max-w-[180px] object-contain object-left";

const themes: { id: Tema; label: string; description: string; icon: React.ElementType }[] = [
  { id: "claro", label: "Claro", description: "Fondo blanco. El tema de referencia de la marca.", icon: RiSunLine },
  { id: "oscuro", label: "Oscuro", description: "Fondo negro, para poca luz.", icon: RiMoonLine },
  { id: "sistema", label: "Sistema", description: "Cambia solo según la apariencia del dispositivo.", icon: RiComputerLine },
];

function useObjectUrl(file: File | null | undefined) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!(file instanceof File)) { setUrl(null); return; }
    const next = URL.createObjectURL(file);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [file]);
  return url;
}

/** Interfaz en miniatura pintada con los tokens del tema indicado. */
function MiniUi({ className = "" }: { className?: string }) {
  return <div className={`flex h-full gap-1.5 bg-bg-weak-25 p-2 ${className}`}>
    <div className="flex w-1/4 flex-col gap-1 pt-1">
      <span className="h-1.5 w-3/4 rounded-full bg-unsua-amarillo"/>
      <span className="h-1 w-full rounded-full bg-bg-soft-200"/>
      <span className="h-1 w-5/6 rounded-full bg-bg-soft-200"/>
    </div>
    <div className="flex flex-1 flex-col gap-1.5 rounded-lg bg-bg-white-0 p-2 shadow-card">
      <span className="h-1.5 w-1/2 rounded-full bg-text-strong-950"/>
      <span className="h-1 w-3/4 rounded-full bg-text-soft-400"/>
      <div className="mt-auto flex gap-1"><span className="h-3 w-8 rounded bg-bg-strong-950"/><span className="h-3 w-6 rounded bg-bg-white-0 ring-1 ring-stroke-soft-200"/></div>
    </div>
  </div>;
}
function ThemeThumb({ tema }: { tema: Tema }) {
  if (tema === "sistema") return <div className="grid h-24 grid-cols-2 overflow-hidden rounded-xl" aria-hidden="true"><MiniUi className="light"/><MiniUi className="dark"/></div>;
  return <div className="h-24 overflow-hidden rounded-xl" aria-hidden="true"><MiniUi className={tema === "claro" ? "light" : "dark"}/></div>;
}

function LogoChip({ slot, src, height = "h-16" }: { slot: LogoSlot; src: string | null; height?: string }) {
  return <div className={`${island(slot)} flex ${height} min-w-0 items-center justify-center rounded-lg bg-bg-weak-25 px-3 ring-1 ring-stroke-soft-200`}>
    {src ? <img src={src} alt="" className="max-h-9 max-w-full object-contain"/> : <span className="flex items-center gap-1.5 text-paragraph-xs text-text-soft-400"><RiImageLine className="size-4" aria-hidden="true"/>Sin archivo</span>}
  </div>;
}

function UploadSlot({ slot, preview, onPick, onRemove }: { slot: LogoSlot; preview: string | null; onPick: (file: File) => void; onRemove: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  return <div className="space-y-3 rounded-xl p-4 ring-1 ring-stroke-soft-200">
    <div className="flex items-baseline justify-between gap-3">
      <p className="text-label-sm">Para fondo {slot}</p>
      <span className="text-paragraph-xs text-text-soft-400">{slot === "claro" ? "Obligatorio" : "Opcional"}</span>
    </div>
    <div className={`${island(slot)} flex h-24 items-center rounded-lg bg-bg-weak-25 px-4`}>
      {preview ? <img src={preview} alt={`Logotipo para fondo ${slot}`} className={logoImg}/> : <span className="flex items-center gap-1.5 text-paragraph-xs text-text-soft-400"><RiImageLine className="size-4" aria-hidden="true"/>{slot === "claro" ? "Sin archivo" : "Se usará la versión clara"}</span>}
    </div>
    <div className="flex flex-wrap gap-2">
      <input ref={input} id={`logo-${slot}`} type="file" accept=".svg,.png,.webp,image/svg+xml,image/png,image/webp" className="hidden" onChange={event => { const file = event.target.files?.[0]; if (file) onPick(file); event.target.value = ""; }}/>
      <Button.Root type="button" variant="basic" size="xsmall" onClick={() => input.current?.click()}><Button.Icon as={RiUpload2Line}/>{preview ? "Reemplazar" : "Subir archivo"}</Button.Root>
      {preview && <Button.Root type="button" variant="basic" mode="ghost" size="xsmall" onClick={onRemove}><Button.Icon as={RiDeleteBinLine}/>Quitar</Button.Root>}
    </div>
  </div>;
}

function TextField({ id, label, value, max, hint, onChange }: { id: keyof typeof TEXT_LIMITS; label: string; value: string; max: number; hint: string; onChange: (value: string) => void }) {
  return <div className="space-y-2">
    <Label.Root htmlFor={`marca-${id}`}>{label}</Label.Root>
    <Input.Root size="small"><Input.Wrapper><Input.Input id={`marca-${id}`} value={value} maxLength={max} autoComplete="off" aria-describedby={`marca-${id}-hint`} onChange={event => onChange(event.target.value)}/></Input.Wrapper></Input.Root>
    <Hint.Root id={`marca-${id}-hint`}>{hint} · {value.length}/{max}</Hint.Root>
  </div>;
}

export default function PersonalizationView({ initial }: { initial: Branding }) {
  const router = useRouter();
  const { tema, setTema } = useTheme();
  const [saved, setSaved] = useState(initial);
  const [draft, setDraft] = useState(() => toDraft(initial));
  const [files, setFiles] = useState<PendingFiles>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const newClaro = useObjectUrl(files.claro);
  const newOscuro = useObjectUrl(files.oscuro);
  const stored = (slot: LogoSlot) => saved.propio[slot] ? `/api/branding/logo/${slot}?v=${saved.propio[slot]!.version}` : null;
  const uploaded: Record<LogoSlot, string | null> = {
    claro: files.claro === null ? null : newClaro ?? stored("claro"),
    oscuro: files.oscuro === null ? null : newOscuro ?? stored("oscuro"),
  };
  const sourcesFor = (id: LogoChoice) => {
    const option = LOGO_OPTIONS.find(item => item.id === id)!;
    return id === "propio" ? { claro: uploaded.claro, oscuro: uploaded.oscuro ?? uploaded.claro } : { claro: option.claro, oscuro: option.oscuro };
  };
  const current = sourcesFor(draft.logo);
  const dirty = !sameDraft(draft, toDraft(saved)) || Object.keys(files).length > 0;
  const missingLight = draft.logo === "propio" && !uploaded.claro;
  const isDefault = sameDraft(draft, toDraft(DEFAULT_BRANDING)) && !Object.keys(files).length;

  const update = (patch: Partial<Draft>) => { setDraft(previous => ({ ...previous, ...patch })); setNotice(""); setError(""); };
  const pick = (slot: LogoSlot, file: File) => {
    setNotice("");
    if (file.size > LOGO_MAX_BYTES) { setError(`El archivo para fondo ${slot} pesa ${Math.ceil(file.size / 1024)} KB. El máximo es 512 KB.`); return; }
    if (!/\.(svg|png|webp)$/i.test(file.name)) { setError(`El archivo para fondo ${slot} debe ser SVG, PNG o WebP.`); return; }
    setError(""); setFiles(previous => ({ ...previous, [slot]: file }));
  };
  const remove = (slot: LogoSlot) => {
    setNotice("");
    setFiles(previous => {
      const next = { ...previous };
      if (saved.propio[slot]) next[slot] = null; else delete next[slot];
      return next;
    });
  };

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!dirty || missingLight || busy) return;
    setBusy(true); setError(""); setNotice("");
    const body = new FormData();
    for (const [key, value] of Object.entries(draft)) body.set(key, value);
    for (const slot of LOGO_SLOTS) {
      const name = slot === "claro" ? "Claro" : "Oscuro";
      const file = files[slot];
      if (file instanceof File) body.set(`logo${name}`, file);
      else if (file === null) body.set(`quitar${name}`, "1");
    }
    try {
      const response = await fetch("/api/branding", { method: "PUT", body });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "No se pudieron guardar los cambios.");
      setSaved(result); setDraft(toDraft(result)); setFiles({});
      setNotice("Cambios guardados. El menú ya muestra la nueva identidad.");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudieron guardar los cambios.");
    } finally { setBusy(false); }
  };

  const status = busy ? "Guardando…" : notice || (missingLight ? "Sube el logotipo para fondo claro para usar un logotipo propio." : dirty ? "Tienes cambios sin guardar." : "Sin cambios pendientes.");

  return <>
    <section className="unsua-card space-y-4 p-5 sm:p-6" aria-labelledby="tema-titulo">
      <div className="space-y-1"><h2 id="tema-titulo" className="text-label-md">Tema</h2><p className="text-paragraph-sm text-text-sub-600">Se aplica al instante y solo en este navegador. También puedes cambiarlo con el botón de sol y luna del encabezado.</p></div>
      <fieldset>
        <legend className="sr-only">Tema de la interfaz</legend>
        <div className="grid gap-3 sm:grid-cols-3">
          {themes.map(option => <label key={option.id} className="unsua-option">
            <input type="radio" name="tema" value={option.id} checked={tema === option.id} onChange={() => setTema(option.id)} className="sr-only"/>
            <ThemeThumb tema={option.id}/>
            <span className="mt-1 flex items-center gap-2 text-label-sm"><option.icon className="size-4 text-text-sub-600" aria-hidden="true"/>{option.label}<span className="unsua-option-check" aria-hidden="true"><RiCheckLine/></span></span>
            <span className="text-paragraph-xs text-text-sub-600">{option.description}</span>
          </label>)}
        </div>
      </fieldset>
    </section>

    <form onSubmit={save} className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
      <div className="min-w-0 space-y-6">
        <section className="unsua-card space-y-4 p-5 sm:p-6" aria-labelledby="logo-titulo">
          <div className="space-y-1"><h2 id="logo-titulo" className="text-label-md">Logotipo</h2><p className="text-paragraph-sm text-text-sub-600">Aparece en el menú lateral, para todas las personas que usan la plataforma.</p></div>
          <fieldset>
            <legend className="sr-only">Logotipo del menú</legend>
            <div className="grid gap-3 sm:grid-cols-2">
              {LOGO_OPTIONS.map(option => {
                const sources = sourcesFor(option.id);
                return <label key={option.id} className="unsua-option">
                  <input type="radio" name="logo" value={option.id} checked={draft.logo === option.id} onChange={() => update({ logo: option.id })} className="sr-only"/>
                  <div className="grid grid-cols-2 gap-2" aria-hidden="true"><LogoChip slot="claro" src={sources.claro}/><LogoChip slot="oscuro" src={sources.oscuro}/></div>
                  <span className="mt-1 flex items-center gap-2 text-label-sm"><span>{option.label}{option.id === "horizontal" && <span className="text-text-soft-400"> · Recomendado</span>}</span><span className="unsua-option-check" aria-hidden="true"><RiCheckLine/></span></span>
                  <span className="text-paragraph-xs text-text-sub-600">{option.description}</span>
                </label>;
              })}
            </div>
          </fieldset>
          {draft.logo === "propio" && <div className="space-y-3">
            <div className="grid gap-4 md:grid-cols-2">{LOGO_SLOTS.map(slot => <UploadSlot key={slot} slot={slot} preview={uploaded[slot]} onPick={file => pick(slot, file)} onRemove={() => remove(slot)}/>)}</div>
            <p className="text-paragraph-xs text-text-sub-600">SVG, PNG o WebP de hasta 512 KB, con fondo transparente. Se muestra a 46 px de alto y hasta 180 px de ancho, así que un logotipo horizontal se lee mejor. Sin versión para fondo oscuro se usa la clara en ambos temas.</p>
          </div>}
        </section>

        <section className="unsua-card space-y-4 p-5 sm:p-6" aria-labelledby="textos-titulo">
          <div className="space-y-1"><h2 id="textos-titulo" className="text-label-md">Textos de identidad</h2><p className="text-paragraph-sm text-text-sub-600">Aparecen en el menú lateral. Deja un campo vacío para ocultarlo.</p></div>
          <div className="grid gap-4 md:grid-cols-2">
            <TextField id="subtitulo" label="Subtítulo bajo el logotipo" value={draft.subtitulo} max={TEXT_LIMITS.subtitulo} hint="Qué es la plataforma" onChange={subtitulo => update({ subtitulo })}/>
            <TextField id="etiqueta" label="Etiqueta" value={draft.etiqueta} max={TEXT_LIMITS.etiqueta} hint="Se muestra como insignia gris" onChange={etiqueta => update({ etiqueta })}/>
            <div className="md:col-span-2"><TextField id="institucion" label="Institución" value={draft.institucion} max={TEXT_LIMITS.institucion} hint="Al pie del menú" onChange={institucion => update({ institucion })}/></div>
          </div>
        </section>
      </div>

      <aside className="min-w-0 space-y-4 xl:sticky xl:top-6 xl:self-start">
        <section className="unsua-card space-y-4 p-5" aria-labelledby="previa-titulo">
          <div className="space-y-1"><h2 id="previa-titulo" className="text-label-md">Vista previa del menú</h2><p className="text-paragraph-xs text-text-sub-600">Con los cambios sin guardar, en tema claro y oscuro.</p></div>
          {LOGO_SLOTS.map(slot => <div key={slot} className={`${island(slot)} space-y-2 rounded-xl bg-bg-weak-25 p-4 ring-1 ring-stroke-soft-200`}>
            {current[slot] ? <img src={current[slot]!} alt="" className={logoImg}/> : <span className="flex h-[46px] items-center gap-1.5 text-paragraph-xs text-text-soft-400"><RiImageLine className="size-4" aria-hidden="true"/>Sin logotipo</span>}
            {draft.subtitulo && <p className="text-paragraph-xs text-text-sub-600">{draft.subtitulo}</p>}
            {draft.etiqueta && <Badge.Root color="gray" size="small">{draft.etiqueta}</Badge.Root>}
            {draft.institucion && <p className="border-t border-stroke-soft-200 pt-2 text-paragraph-xs text-text-sub-600">{draft.institucion}</p>}
          </div>)}
        </section>
        <div className="space-y-3">
          {error && <Alert.Root status="error" role="alert"><Alert.Icon as={RiErrorWarningLine}/><p>{error}</p></Alert.Root>}
          <div className="flex flex-wrap gap-3">
            <Button.Root type="submit" variant="primary" disabled={!dirty || missingLight || busy}>{busy ? "Guardando…" : "Guardar cambios"}</Button.Root>
            <Button.Root type="button" variant="basic" disabled={busy || isDefault} onClick={() => { update(toDraft(DEFAULT_BRANDING)); setFiles({}); }}><Button.Icon as={RiRestartLine}/>Restablecer</Button.Root>
          </div>
          <p role="status" className="text-paragraph-xs text-text-sub-600">{status}</p>
          <p className="text-paragraph-xs text-text-soft-400">«Restablecer» vuelve a los valores de UN-SUA. Los logotipos que subiste se conservan hasta que los quites.</p>
        </div>
      </aside>
    </form>
  </>;
}
