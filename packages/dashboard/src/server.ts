import { createServer } from "node:http";
import { writeFileSync } from "node:fs";
import { DaemonClient, ensureClinexDirs, getClinexPaths } from "@clinex/core";

export interface DashboardStartOptions {
  socketPath?: string;
  preferredPort?: number;
  host?: string;
}

export interface DashboardHandle {
  host: string;
  port: number;
  url: string;
  close: () => Promise<void>;
}

const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Clinex Dashboard</title>
    <style>
      :root { --bg: #0f172a; --panel: #111827; --text: #e5e7eb; --muted: #94a3b8; --accent: #22d3ee; }
      body { margin: 0; font-family: ui-sans-serif, system-ui, sans-serif; background: radial-gradient(circle at 20% 0%, #1e293b, #0f172a 40%); color: var(--text); }
      .wrap { max-width: 1120px; margin: 0 auto; padding: 24px; }
      h1 { margin: 0 0 16px; font-size: 28px; }
      .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 16px; }
      .card { background: rgba(17, 24, 39, 0.85); border: 1px solid #334155; border-radius: 14px; padding: 16px; }
      .title { font-size: 14px; color: var(--muted); text-transform: uppercase; letter-spacing: 0.08em; margin-bottom: 8px; }
      table { width: 100%; border-collapse: collapse; font-size: 13px; }
      td, th { border-bottom: 1px solid #334155; padding: 8px 4px; text-align: left; }
      .accent { color: var(--accent); font-weight: 600; }
      .meta { color: var(--muted); font-size: 12px; margin-top: 8px; }
      code { color: #67e8f9; }
    </style>
  </head>
  <body>
    <div class="wrap">
      <h1>Clinex Local Dashboard</h1>
      <div class="grid">
        <section class="card">
          <div class="title">Active Sessions</div>
          <div id="sessions"></div>
        </section>
        <section class="card">
          <div class="title">Usage Metrics</div>
          <div id="metrics"></div>
        </section>
      </div>
      <p class="meta">Local-only view. No telemetry upload.</p>
    </div>
    <script>
      async function load() {
        const [sessionsRes, metricsRes] = await Promise.all([
          fetch('/api/sessions'),
          fetch('/api/metrics')
        ]);

        const sessions = await sessionsRes.json();
        const metrics = await metricsRes.json();

        document.getElementById('sessions').innerHTML = renderSessions(sessions);
        document.getElementById('metrics').innerHTML = renderMetrics(metrics);
      }

      function renderSessions(rows) {
        if (!rows.length) return '<p>No sessions yet.</p>';
        const body = rows.slice(0, 12).map((row) =>
          '<tr><td><code>' + row.id.slice(0, 8) + '</code></td><td>' + row.workspaceName + '</td><td>' + Math.round((row.tokenUsed / row.tokenLimit) * 100) + '%</td><td>' + row.status + '</td></tr>'
        ).join('');

        return '<table><thead><tr><th>ID</th><th>Workspace</th><th>Budget</th><th>Status</th></tr></thead><tbody>' + body + '</tbody></table>';
      }

      function renderMetrics(rows) {
        if (!rows.length) return '<p>No usage metrics yet.</p>';
        const body = rows.slice(0, 12).map((row) =>
          '<tr><td>' + row.day + '</td><td>' + row.workspacePath.split('/').pop() + '</td><td>' + (row.tokensIn + row.tokensOut) + '</td><td class=\"accent\">$' + row.cost.toFixed(4) + '</td></tr>'
        ).join('');

        return '<table><thead><tr><th>Day</th><th>Workspace</th><th>Tokens</th><th>Cost</th></tr></thead><tbody>' + body + '</tbody></table>';
      }

      load();
      setInterval(load, 8000);
    </script>
  </body>
</html>`;

const findOpenPort = async (host: string, preferredPort: number): Promise<number> =>
  new Promise((resolve) => {
    let port = preferredPort;

    const tryNext = () => {
      const probe = createServer();
      probe.unref();
      probe.once("error", () => {
        port += 1;
        tryNext();
      });
      probe.once("listening", () => {
        probe.close(() => resolve(port));
      });
      probe.listen(port, host);
    };

    tryNext();
  });

export const startDashboard = async (options: DashboardStartOptions = {}): Promise<DashboardHandle> => {
  const paths = getClinexPaths();
  ensureClinexDirs(paths);

  const host = options.host ?? "127.0.0.1";
  const port = await findOpenPort(host, options.preferredPort ?? 7777);
  const daemon = new DaemonClient(options.socketPath ?? paths.socketPath);

  const server = createServer(async (req, res) => {
    if (!req.url) {
      res.writeHead(400).end("Bad request");
      return;
    }

    if (req.url === "/") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(html);
      return;
    }

    if (req.url === "/api/sessions") {
      const sessions = await daemon.call("listSessions", { limit: 30 });
      res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify(sessions));
      return;
    }

    if (req.url === "/api/metrics") {
      await daemon.call("metrics.syncClineHistory");
      const metrics = await daemon.call("metrics.list", { limit: 30 });
      res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify(metrics));
      return;
    }

    res.writeHead(404, { "content-type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ error: "not found" }));
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      server.off("error", reject);
      resolve();
    });
  });

  const state = {
    host,
    port,
    url: `http://${host}:${port}`,
    startedAt: Date.now()
  };

  writeFileSync(paths.dashboardStatePath, JSON.stringify(state, null, 2));

  return {
    ...state,
    close: async () => {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => {
          if (error) {
            reject(error);
            return;
          }
          resolve();
        });
      });
    }
  };
};
