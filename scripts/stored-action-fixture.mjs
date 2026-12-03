import { createServer } from 'node:http';
import { existsSync } from 'node:fs';

const port = Number(process.argv[2]);
const brokenMarker = process.argv[3];

createServer((_request, response) => {
  const broken = brokenMarker && existsSync(brokenMarker);
  response.setHeader('content-type', 'text/html');
  response.end(
    '<!doctype html><html><body><main id="main"><button id="checkout" style="display:' +
      (broken ? 'none' : 'block') +
      '">Checkout</button></main></body></html>',
  );
}).listen(port, '127.0.0.1');
