function createUpdaterClient({ url, token }) {
  if (!url || !token) return null;
  return async (method, path, body) => {
    try {
      const response = await fetch(new URL(path, url), {
        method,
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(method === "POST" ? 20 * 60 * 1000 : 20000),
        redirect: "error",
      });
      return { status: response.status, body: await response.json() };
    } catch {
      return { status: 503, body: { error: "无法连接更新容器" } };
    }
  };
}

module.exports = { createUpdaterClient };
