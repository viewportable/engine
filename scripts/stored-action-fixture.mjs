import { createServer } from 'node:http';
import { existsSync } from 'node:fs';

const port = Number(process.argv[2]);
const brokenMarker = process.argv[3];
const unavailableMarker = process.argv[4];

createServer((request, response) => {
  if (unavailableMarker && existsSync(unavailableMarker) && request.url === '/settings') {
    response.writeHead(503);
    response.end('Unavailable');
    return;
  }
  const broken = brokenMarker && existsSync(brokenMarker) && request.url !== '/settings';
  response.setHeader('content-type', 'text/html');
  response.end(
    '<!doctype html><html><body><main id="main"><button id="checkout" style="display:' +
      (broken ? 'none' : 'block') +
      '">Checkout</button></main></body></html>',
  );
}).listen(port, '127.0.0.1');
