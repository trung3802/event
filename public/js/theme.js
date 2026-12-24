(() => {
  const saved = localStorage.getItem('ld_theme') || 'dark';
  if (saved === 'dark') document.documentElement.classList.add('dark');
  else document.documentElement.classList.remove('dark');

  function syncThemeLabel() {
    const isDark = document.documentElement.classList.contains('dark');
    const lbl = document.getElementById('themeLabel');
    const ico = document.getElementById('themeIcon');
    if (lbl) lbl.textContent = isDark ? 'Giao diện Tối' : 'Giao diện Sáng';
    if (ico) ico.textContent = isDark ? '🌙' : '☀️';
  }

  window.addEventListener('DOMContentLoaded', syncThemeLabel);

  window.toggleTheme = () => {
    const isDark = document.documentElement.classList.toggle('dark');
    localStorage.setItem('ld_theme', isDark ? 'dark' : 'light');
    syncThemeLabel();
  };

  // Global Non-Blocking Toast Notification Engine
  function ensureToastStack() {
    let stack = document.getElementById('ldToastStack');
    if (!stack) {
      stack = document.createElement('div');
      stack.id = 'ldToastStack';
      stack.className = 'ld-toast-stack';
      document.body.appendChild(stack);
    }
    return stack;
  }

  window.notify = (message, type = 'success', duration = 3600) => {
    if (!document.body) return;
    const stack = ensureToastStack();
    const styles = {
      success: { icon: '✅', border: 'border-emerald-500/45', titleCls: 'text-emerald-400' },
      error:   { icon: '⚠️', border: 'border-rose-500/50',    titleCls: 'text-rose-400' },
      warning: { icon: '🔔', border: 'border-amber-500/50',   titleCls: 'text-amber-400' },
      info:    { icon: '✨', border: 'border-sky-500/45',     titleCls: 'text-sky-400' }
    };
    const st = styles[type] || styles.info;

    const item = document.createElement('div');
    item.className = `ld-toast-item ${st.border}`;

    const iconSpan = document.createElement('span');
    iconSpan.className = 'text-base leading-none mt-0.5 shrink-0';
    iconSpan.textContent = st.icon;

    const bodyDiv = document.createElement('div');
    bodyDiv.className = 'flex-1 min-w-0 text-xs font-semibold leading-relaxed';
    bodyDiv.textContent = String(message || '');

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'text-slate-400 hover:text-slate-200 text-xs font-bold px-1';
    closeBtn.textContent = '✕';
    closeBtn.onclick = () => item.remove();

    item.append(iconSpan, bodyDiv, closeBtn);
    stack.appendChild(item);

    setTimeout(() => {
      item.style.opacity = '0';
      item.style.transform = 'translateX(1rem)';
      item.style.transition = 'all 0.22s ease';
      setTimeout(() => item.remove(), 230);
    }, duration);
  };
})();
