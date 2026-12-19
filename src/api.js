const API_ROOT = '/api';

export async function apiRequest(path, { method = 'GET', body, formData, authEvent = true } = {}) {
  const options = { method, headers: {} };
  if (formData) {
    options.body = formData;
  } else if (body !== undefined) {
    options.headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(body);
  }
  const response = await fetch(`${API_ROOT}${path}`, options);
  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    try {
      const data = await response.json();
      message = data.detail || message;
    } catch {
      // Keep the HTTP error when the response is not JSON.
    }
    const error = new Error(message);
    error.status = response.status;
    if (response.status === 401 && authEvent && path !== '/auth/login') {
      window.dispatchEvent(new CustomEvent('lumina:unauthorized'));
    }
    throw error;
  }
  if (response.status === 204) return null;
  return response.json();
}
