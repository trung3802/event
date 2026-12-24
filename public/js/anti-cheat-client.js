// (() => {
//   let reported = false;
//   function sendAlert(detail) {
//     if (reported) return;
//     reported = true;
//     setTimeout(() => { reported = false; }, 15000);
//     fetch('/api/security/alert', {
//       method: 'POST',
//       headers: { 'Content-Type': 'application/json' },
//       body: JSON.stringify({ detail, path: location.pathname })
//     }).catch(() => {});
//   }

//   // Chan phim tat mo DevTools & chuot phai tren man hinh quay LED
//   document.addEventListener('contextmenu', (e) => {
//     e.preventDefault();
//     sendAlert('Cố gắng mở menu chuột phải trên màn hình quay');
//   });

//   document.addEventListener('keydown', (e) => {
//     const key = e.key.toUpperCase();
//     if (
//       key === 'F12' ||
//       (e.ctrlKey && e.shiftKey && ['I', 'J', 'C'].includes(key)) ||
//       (e.ctrlKey && key === 'U')
//     ) {
//       e.preventDefault();
//       sendAlert(`Phát hiện tổ hợp phím mở DevTools (${key})`);
//     }
//   });

//   // Phat hien chenh lech kich thuoc cua so khi dock DevTools
//   setInterval(() => {
//     const wDiff = window.outerWidth - window.innerWidth;
//     const hDiff = window.outerHeight - window.innerHeight;
//     if (wDiff > 180 || hDiff > 180) {
//       sendAlert(`Nghi vấn cửa sổ DevTools đang mở (delta=${wDiff}x${hDiff})`);
//     }
//   }, 4000);
// })();
