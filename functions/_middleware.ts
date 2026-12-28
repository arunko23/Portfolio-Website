export const onRequest: PagesFunction = async (context) => {
  const { request, next } = context;

  // Ensure any case variation like /Training or trailing slash redirects to /training
  const url = new URL(request.url);
  const normalizedPath = url.pathname.toLowerCase().replace(/\/+$/, "");
  if (normalizedPath === "/training" && url.pathname !== "/training") {
    return Response.redirect(`${url.origin}/training${url.search}`, 301);
  }
  if (normalizedPath === "/moc" && url.pathname !== "/MOC") {
    return Response.redirect(`${url.origin}/MOC${url.search}`, 301);
  }
  if (normalizedPath === "/maplocate" && url.pathname !== "/MapLocate") {
    return Response.redirect(`${url.origin}/MapLocate${url.search}`, 301);
  }
  if (normalizedPath === "/pilot" && url.pathname !== "/pilot") {
    return Response.redirect(`${url.origin}/pilot${url.search}`, 301);
  }

  // Handle preflight requests
  if (request.method === "OPTIONS") {
    return new Response(null, {
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Developer-Key, X-Cron-Key",
      },
    });
  }

  // Pass request to the next handler
  const response = await next();

  // Add CORS headers to the response
  const corsHeaders = new Headers(response.headers);
  corsHeaders.set("Access-Control-Allow-Origin", "*");
  corsHeaders.set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
  corsHeaders.set("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Developer-Key, X-Cron-Key");

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers: corsHeaders,
  });
};
