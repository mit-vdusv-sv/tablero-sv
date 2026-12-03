// Copie este archivo como config.js y complete SOLO valores públicos (nunca secretos ni claves).
window.PIZARRA_CONFIG = {
  // URL del Web App de Apps Script (termina en /exec). Es pública; la protección está en el backend (sesión por código).
  API_URL: 'https://script.google.com/macros/s/REEMPLAZAR_ID_DE_DESPLIEGUE/exec',
  // URL del Worker de notificaciones push (opcional; vacío = sin notificaciones push).
  PUSH_URL: 'https://pizarra-vdu-push.REEMPLAZAR.workers.dev',
  // true solo si el backend tiene CONSULTA_PUBLICA=1 (consulta sin código). Por defecto false.
  CONSULTA_PUBLICA: false
};
