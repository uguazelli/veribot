export const api = async (path: string, opts: RequestInit = {}) => {
  const headers = new Headers(opts.headers);
  const token = localStorage.getItem('vb-token');

  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (opts.body && !(opts.body instanceof FormData)) headers.set('Content-Type', 'application/json');

  const response = await fetch(path, { ...opts, headers });
  const data = await response.json().catch(() => ({}));

  if (!response.ok) throw new Error(data.message || 'Request failed');

  return data;
};
