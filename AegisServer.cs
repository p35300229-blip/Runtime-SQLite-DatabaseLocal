using System;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Text;
using System.Text.Json;

namespace Aegis
{
    /// <summary>JSON API plus static file hosting for the operations dashboard.</summary>
    public sealed class AegisServer : IDisposable
    {
        private static readonly JsonSerializerOptions JsonOptions = new JsonSerializerOptions
        {
            PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
            WriteIndented = false
        };

        private readonly HttpListener listener = new HttpListener();
        private readonly Simulation sim;
        private readonly string? webRoot;

        public AegisServer(string prefix, Simulation simulation)
        {
            listener.Prefixes.Add(prefix);
            sim = simulation;
            webRoot = FindWebRoot();
        }

        public void Start()
        {
            listener.Start();
        }

        public void Stop()
        {
            try
            {
                if (listener.IsListening)
                {
                    listener.Stop();
                }
            }
            catch (ObjectDisposedException)
            {
            }
        }

        public void Run()
        {
            while (listener.IsListening)
            {
                HttpListenerContext? ctx = null;
                try
                {
                    ctx = listener.GetContext();
                    HandleRequest(ctx);
                }
                catch (HttpListenerException)
                {
                    if (!listener.IsListening)
                    {
                        break;
                    }
                }
                catch (ObjectDisposedException)
                {
                    break;
                }
                catch (Exception loopEx)
                {
                    Console.Error.WriteLine("[AEGIS] Recoverable request error: " + loopEx.Message);
                    if (ctx != null)
                    {
                        try { ctx.Response.Abort(); } catch { }
                    }
                }
            }
        }

        private void HandleRequest(HttpListenerContext ctx)
        {
            HttpListenerResponse res = ctx.Response;
            try
            {
                res.Headers["Cache-Control"] = "no-store";
                string method = ctx.Request.HttpMethod;
                string path = (ctx.Request.Url?.AbsolutePath ?? "/").TrimEnd('/');
                if (path.Length == 0)
                {
                    path = "/";
                }

                if (path.StartsWith("/api", StringComparison.Ordinal))
                {
                    HandleApi(ctx, method, path);
                    return;
                }

                if (method != "GET" && method != "HEAD")
                {
                    throw ApiException.MethodNotAllowed("Only GET is supported for pages.");
                }

                if (TryServeStatic(res, path))
                {
                    return;
                }

                throw ApiException.NotFound("Page not found: " + path);
            }
            catch (ApiException ex)
            {
                WriteJson(res, ex.StatusCode, new Dictionary<string, object?>
                {
                    { "error", ex.Message },
                    { "code", ex.ErrorCode }
                });
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine("[AEGIS] Unhandled request error: " + ex);
                TryWriteError(res, 500, new Dictionary<string, object?>
                {
                    { "error", "Internal server error" },
                    { "code", "internal_error" }
                });
            }
            finally
            {
                try { res.Close(); } catch { }
            }
        }

        private void HandleApi(HttpListenerContext ctx, string method, string path)
        {
            if (path == "/api/config" && method == "GET")
            {
                string mapsKey = Environment.GetEnvironmentVariable("GOOGLE_MAPS_API_KEY") ?? "";
                WriteJson(ctx.Response, 200, new Dictionary<string, object?>
                {
                    { "googleMapsKey", mapsKey }
                });
                return;
            }

            if (path == "/api/state" && method == "GET")
            {
                WriteJson(ctx.Response, 200, sim.Snapshot());
                return;
            }

            if (path == "/api/requests" && method == "POST")
            {
                OrderBody? body = ReadJson<OrderBody>(ctx.Request);
                if (body == null)
                {
                    throw ApiException.BadRequest("Request body is empty.");
                }

                ReliefOrder order = sim.CreateOrder(
                    body.Item ?? "",
                    body.Quantity,
                    body.Zone ?? "",
                    body.Priority ?? "normal");

                WriteJson(ctx.Response, 201, order);
                return;
            }

            if (path == "/api/simulate" && method == "POST")
            {
                sim.InjectStorm();
                WriteJson(ctx.Response, 200, new Dictionary<string, object?> { { "ok", true } });
                return;
            }

            if (path == "/api/speed" && method == "POST")
            {
                SpeedBody? body = ReadJson<SpeedBody>(ctx.Request);
                if (body == null)
                {
                    throw ApiException.BadRequest("Request body is empty.");
                }

                if (body.Value < 0 || body.Value > 8)
                {
                    throw ApiException.BadRequest("Speed must be between 0 and 8.");
                }

                sim.Speed = body.Value;
                WriteJson(ctx.Response, 200, new Dictionary<string, object?> { { "speed", sim.Speed } });
                return;
            }

            if (path == "/api/reset" && method == "POST")
            {
                sim.Reset();
                WriteJson(ctx.Response, 200, new Dictionary<string, object?> { { "reset", true } });
                return;
            }

            throw ApiException.NotFound("No API route for " + method + " " + path + ".");
        }

        private bool TryServeStatic(HttpListenerResponse res, string path)
        {
            if (webRoot == null)
            {
                return false;
            }

            string rel = path.TrimStart('/');
            if (rel.Length == 0)
            {
                rel = "index.html";
            }

            if (rel.Contains("..", StringComparison.Ordinal))
            {
                return false;
            }

            string full = Path.GetFullPath(Path.Combine(webRoot, rel.Replace('/', Path.DirectorySeparatorChar)));
            if (!full.StartsWith(webRoot, StringComparison.OrdinalIgnoreCase) || !File.Exists(full))
            {
                return false;
            }

            byte[] bytes = File.ReadAllBytes(full);
            res.StatusCode = 200;
            res.ContentType = ContentType(full);
            res.ContentLength64 = bytes.Length;
            res.OutputStream.Write(bytes, 0, bytes.Length);
            res.OutputStream.Flush();
            return true;
        }

        private static string? FindWebRoot()
        {
            var candidates = new List<string>
            {
                Path.Combine(Environment.CurrentDirectory, "wwwroot"),
                Path.Combine(AppContext.BaseDirectory, "wwwroot"),
                Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "..", "..", "..", "wwwroot"))
            };

            foreach (string candidate in candidates)
            {
                if (Directory.Exists(candidate))
                {
                    return Path.GetFullPath(candidate);
                }
            }

            return null;
        }

        private static string ContentType(string file)
        {
            switch (Path.GetExtension(file).ToLowerInvariant())
            {
                case ".html": return "text/html; charset=utf-8";
                case ".css": return "text/css; charset=utf-8";
                case ".js": return "application/javascript; charset=utf-8";
                case ".json": return "application/json; charset=utf-8";
                case ".svg": return "image/svg+xml";
                case ".png": return "image/png";
                case ".ico": return "image/x-icon";
                default: return "application/octet-stream";
            }
        }

        private static T? ReadJson<T>(HttpListenerRequest req) where T : class
        {
            if (!req.HasEntityBody)
            {
                return null;
            }

            using (var reader = new StreamReader(req.InputStream, req.ContentEncoding ?? Encoding.UTF8))
            {
                string text = reader.ReadToEnd();
                if (string.IsNullOrWhiteSpace(text))
                {
                    return null;
                }

                try
                {
                    return JsonSerializer.Deserialize<T>(text, JsonOptions);
                }
                catch (JsonException)
                {
                    throw ApiException.BadRequest("Request body is not valid JSON.");
                }
            }
        }

        private static void WriteJson(HttpListenerResponse res, int status, object body)
        {
            byte[] payload = JsonSerializer.SerializeToUtf8Bytes(body, JsonOptions);
            res.StatusCode = status;
            res.ContentType = "application/json; charset=utf-8";
            res.ContentLength64 = payload.Length;
            res.OutputStream.Write(payload, 0, payload.Length);
            res.OutputStream.Flush();
        }

        private static void TryWriteError(HttpListenerResponse res, int status, Dictionary<string, object?> body)
        {
            try
            {
                WriteJson(res, status, body);
            }
            catch (Exception)
            {
                try { res.Abort(); } catch { }
            }
        }

        public void Dispose()
        {
            try { listener.Close(); } catch { }
        }

        private sealed class OrderBody
        {
            public string? Item { get; set; }
            public int Quantity { get; set; }
            public string? Zone { get; set; }
            public string? Priority { get; set; }
        }

        private sealed class SpeedBody
        {
            public int Value { get; set; }
        }
    }
}
