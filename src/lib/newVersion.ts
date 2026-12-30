/** After a new version is published, a tab left open can no longer load the parts it
 *  had not opened yet. Instead of failing silently, offer to reload. */
export function offerReloadOnNewVersion(): void {
  window.addEventListener('vite:preloadError', () => {
    if (document.getElementById('new-version-bar')) return;
    const es = (document.documentElement.lang || 'es').startsWith('es');
    const bar = document.createElement('div');
    bar.id = 'new-version-bar';
    bar.setAttribute('role', 'alert');
    bar.setAttribute('data-html2canvas-ignore', '');
    bar.style.cssText = 'position:fixed;left:16px;right:16px;bottom:16px;z-index:99999;margin:0 auto;max-width:520px;display:flex;gap:16px;align-items:center;justify-content:space-between;padding:14px 18px;border-radius:14px;background:#0f172a;border:1px solid #f59e0b;color:#f8fafc;font:600 14px/1.4 system-ui,sans-serif;box-shadow:0 10px 30px rgba(0,0,0,.4)';
    const text = document.createElement('span');
    text.textContent = es ? 'Hay una versión nueva de Alpha Stage. Recarga la página para seguir.' : 'A new version of Alpha Stage is available. Reload the page to continue.';
    const button = document.createElement('button');
    button.textContent = es ? 'Recargar' : 'Reload';
    button.style.cssText = 'flex:none;padding:10px 16px;border-radius:10px;border:0;background:#f59e0b;color:#0f172a;font:700 14px system-ui,sans-serif;cursor:pointer';
    button.onclick = () => window.location.reload();
    bar.append(text, button);
    document.body.appendChild(bar);
  });
}
