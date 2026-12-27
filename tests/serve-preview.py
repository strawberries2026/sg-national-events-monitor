#!/usr/bin/env python3
'''Local static test host for production and Cloudflare-style clean HTML routes.
No external requests. Only used by the preview regression workflow.
'''
import argparse
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit

PREFIX = '/sg-national-events-monitor/'
ALIASES = {
    PREFIX+'index.html': PREFIX,
    PREFIX+'pwa-check.html': PREFIX+'pwa-check',
    PREFIX+'public-holidays-5r1/index.html': PREFIX+'public-holidays-5r1/',
}

class Handler(SimpleHTTPRequestHandler):
    def do_GET(self):
        path = urlsplit(self.path).path
        if args.clean and path in ALIASES:
            suffix = ('?' + urlsplit(self.path).query) if urlsplit(self.path).query else ''
            self.send_response(308)
            self.send_header('Location', ALIASES[path] + suffix)
            self.send_header('Content-Length', '0')
            self.end_headers()
            return
        if args.clean and path == PREFIX+'pwa-check':
            self.path = PREFIX+'pwa-check.html'
        return super().do_GET()

if __name__ == '__main__':
    ap=argparse.ArgumentParser()
    ap.add_argument('--port', type=int, required=True)
    ap.add_argument('--directory', required=True)
    ap.add_argument('--clean', action='store_true')
    args=ap.parse_args()
    from functools import partial
    server=ThreadingHTTPServer(('127.0.0.1',args.port),partial(Handler,directory=args.directory))
    server.serve_forever()
