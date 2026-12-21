import { createServer } from 'node:http';
import { once } from 'node:events';

// A fictional documentation site. Its Markdown variant deliberately omits Vary.
export async function exampleSite() {
  const server = createServer((req, res) => {
    const url = new URL(req.url, origin);
    const send = (type, body) => {
      res.setHeader('Content-Type', type + '; charset=utf-8');
      res.end(body);
    };
    switch (url.pathname) {
      case '/':
      case '/guide/': {
        const title = url.pathname === '/' ? 'Field Notes' : 'Getting started';
        if (req.headers.accept === 'text/markdown') {
          return send('text/markdown', '# ' + title + '\n\nRecord a trail observation.\n');
        }
        res.setHeader('Vary', 'Accept');
        return send('text/html', `<!doctype html>
          <html lang="en"><head>
            <title>${title}</title>
            <meta name="description" content="Record a trail observation.">
            <link rel="canonical" href="${origin}${url.pathname}">
            <script type="application/ld+json">{"@context":"https://schema.org","@type":"WebPage","name":"${title}"}</script>
          </head><body>
            <main><h1>${title}</h1><p>Record a trail observation.</p>
              <p><a href="/guide/">Read the guide</a></p>
            </main>
          </body></html>`);
      }
      case '/robots.txt':
        return send('text/plain', 'User-agent: GPTBot\nDisallow: /guide/\n\nUser-agent: *\nAllow: /\n');
      case '/sitemap.xml':
        return send('application/xml', `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
          <url><loc>${origin}/</loc></url><url><loc>${origin}/guide/</loc></url>
        </urlset>`);
      case '/llms.txt':
        return send('text/plain', '# Field Notes\n\n## Pages\n\n- [Guide](' + origin + '/guide/)\n');
      default:
        res.writeHead(404).end();
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  return { server, origin };
}
