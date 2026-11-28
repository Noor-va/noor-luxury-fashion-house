const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');

function waitForServer(port, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    const start = Date.now();

    const tryConnect = () => {
      const req = http.request({ hostname: '127.0.0.1', port, path: '/api/health', method: 'GET' }, (res) => {
        res.resume();
        resolve();
      });

      req.on('error', () => {
        if (Date.now() - start > timeoutMs) {
          reject(new Error(`Server did not start on port ${port}`));
          return;
        }
        setTimeout(tryConnect, 200);
      });

      req.end();
    };

    tryConnect();
  });
}

function postJson(port, pathName, payload) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(payload);
    const req = http.request({
      hostname: '127.0.0.1',
      port,
      path: pathName,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(data)
      }
    }, (res) => {
      let body = '';
      res.on('data', (chunk) => {
        body += chunk;
      });
      res.on('end', () => {
        try {
          resolve(JSON.parse(body));
        } catch (error) {
          reject(error);
        }
      });
    });

    req.on('error', reject);
    req.write(data);
    req.end();
  });
}

test('register endpoint works without database configuration', async () => {
  const port = 4101;
  const serverProcess = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env,
      PORT: String(port),
      DB_HOST: '',
      DB_USER: '',
      DB_PASSWORD: '',
      DB_NAME: '',
      JWT_SECRET: 'test-secret'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  try {
    await waitForServer(port, 10000);

    const result = await postJson(port, '/api/register', {
      name: 'Test User',
      email: 'test@example.com',
      password: 'Password123!'
    });

    assert.equal(result.message, 'User registered successfully');
    assert.ok(result.token);
    assert.equal(result.user.email, 'test@example.com');
  } finally {
    serverProcess.kill('SIGTERM');
  }
});
