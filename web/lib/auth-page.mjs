// Página de UN-SUA para cuando el acceso se rechaza en una navegación (no en
// una API). Mismo estilo que la página de inicio de sesión de Cloudflare
// (deploy/cloudflare/access-login.liquid.html). Sin JavaScript.

const escape = (/** @type {string} */ text) => text.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);

/**
 * @param {{ status: number, message: string, mode: "local" | "cloudflare" | "unknown", path: string }} input
 * @returns {{ title: string, body: string, actions: { href: string, label: string, primary?: boolean }[] }}
 */
export function describeDenial({ status, message, mode, path }) {
  const logout = { href: "/cdn-cgi/access/logout", label: "Entrar con otro correo" };
  if (status === 503) return { title: "El acceso remoto aún no está listo", body: "Quien administra el panel debe completar la configuración de Cloudflare Access en la Raspberry. Mientras tanto, el panel solo se abre desde el propio equipo.", actions: [] };
  if (status === 401) return { title: "Vuelve a iniciar sesión", body: "Tu sesión venció o no se pudo verificar. Entra de nuevo con tu correo autorizado y te llegará un código de un solo uso.", actions: [{ href: path, label: "Iniciar sesión", primary: true }, logout] };
  if (/no tiene acceso/.test(message)) return { title: "Tu correo no tiene acceso", body: "Entraste con un correo que no está autorizado para este panel. Usa otro correo o pide acceso al equipo del proyecto.", actions: [{ ...logout, primary: true }] };
  if (mode === "local") return { title: "Solo acceso local", body: "Este equipo acepta únicamente conexiones desde el propio equipo, en 127.0.0.1 o localhost con los puertos 3100 y 3101.", actions: [] };
  return { title: "No se pudo abrir esta página", body: `${message} Abre el panel desde su dirección oficial.`, actions: [] };
}

/** @param {Parameters<typeof describeDenial>[0]} input */
export function authPageHtml(input) {
  const { title, body, actions } = describeDenial(input);
  const buttons = actions.map(a => `<a class="boton${a.primary ? " principal" : ""}" href="${escape(a.href)}">${escape(a.label)}</a>`).join("");
  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escape(title)} · UN-SUA</title>
<link rel="icon" href="/marca/unsua-isotipo-color-512.png">
<style>
  :root { color-scheme: light; --verde: #075735; --texto: #11382d; --sub: #525252; --suave: #6b6b6b; --linea: #e8e8e8; }
  * { box-sizing: border-box; }
  html, body { margin: 0; min-height: 100%; }
  body { min-height: 100vh; display: flex; align-items: center; padding: 48px max(16px, 6vw); font-family: Inter, system-ui, -apple-system, "Segoe UI", sans-serif; color: var(--texto); background: #fcfefb url("/marca/unsua-hero-background.webp") right bottom / cover no-repeat; }
  main { width: 100%; max-width: 440px; display: flex; flex-direction: column; gap: 20px; padding: 32px; border-radius: 16px; background: #ffffff; box-shadow: 0 24px 48px -24px rgb(17 56 45 / 0.25), 0 0 0 1px rgb(17 56 45 / 0.06); }
  img.logo { width: 168px; height: auto; display: block; }
  h1 { margin: 0; font-size: 26px; line-height: 32px; font-weight: 700; letter-spacing: -0.025em; text-wrap: balance; }
  p { margin: 0; font-size: 15px; line-height: 22px; color: var(--sub); }
  .acciones { display: flex; flex-wrap: wrap; gap: 12px; }
  .boton { display: inline-flex; align-items: center; height: 40px; padding: 0 16px; border-radius: 10px; font-size: 14px; font-weight: 500; text-decoration: none; color: var(--sub); background: #ffffff; box-shadow: 0 0 0 1px var(--linea); }
  .boton:hover { color: var(--texto); background: #fafafa; }
  .boton.principal { color: #ffffff; background: var(--verde); box-shadow: none; }
  .boton.principal:hover { background: #086b3a; }
  .boton:focus-visible { outline: 2px solid var(--verde); outline-offset: 2px; }
  footer { padding-top: 16px; border-top: 1px solid var(--linea); font-size: 12px; line-height: 16px; color: var(--suave); }
  @media (max-width: 640px) { body { align-items: flex-start; background-position: 70% bottom; } main { padding: 24px; } }
</style>
</head>
<body>
<main>
  <img class="logo" src="/marca/unsua-horizontal-color.svg" alt="UN-SUA" width="168" height="52">
  <h1>${escape(title)}</h1>
  <p>${escape(body)}</p>
  ${buttons ? `<div class="acciones">${buttons}</div>` : ""}
  <footer>Monitorización fotovoltaica · Universidad Nacional de Colombia</footer>
</main>
</body>
</html>`;
}
