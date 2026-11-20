import './citymap.css';
import { CityMapStudio } from './CityMapStudio';

const host = document.querySelector<HTMLElement>('#citymap-root');
if (!host) {
  document.body.textContent = 'CityMap Studio: missing #citymap-root host.';
} else {
  try {
    const studio = new CityMapStudio(host);
    window.addEventListener('pagehide', () => studio.dispose(), { once: true });
  } catch (error) {
    console.error(error);
    host.innerHTML = `<div style="padding:40px;color:#ffb4ae;font:14px/1.7 Segoe UI,sans-serif">
      <h1 style="font-size:20px">CityMap Studio 无法启动</h1>
      <pre style="white-space:pre-wrap">${String(error instanceof Error ? `${error.message}\n${error.stack ?? ''}` : error).replace(/[<>&]/g, '')}</pre>
      <p style="color:#9fb4c5">请使用 <code>pnpm run citymap</code> 启动开发服务器后重新打开。</p>
    </div>`;
  }
}
