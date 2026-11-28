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

function requestJson(port, method, pathName, payload) {
  return new Promise((resolve, reject) => {
    const data = payload ? JSON.stringify(payload) : null;
    const options = {
      hostname: '127.0.0.1',
      port,
      path: pathName,
      method,
      headers: {}
    };

    if (data) {
      options.headers['Content-Type'] = 'application/json';
      options.headers['Content-Length'] = Buffer.byteLength(data);
    }

    const req = http.request(options, (res) => {
      let body = '';
      res.on('data', (chunk) => {
        body += chunk;
      });
      res.on('end', () => {
        try {
          resolve(body ? JSON.parse(body) : {});
        } catch (error) {
          reject(error);
        }
      });
    });

    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

test('employee CRUD endpoints work', async () => {
  const port = 4102;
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

    const created = await requestJson(port, 'POST', '/api/employees', {
      name: 'Ali Khan',
      age: 30,
      email: 'ali@example.com',
      salary: 50000,
      city: 'Karachi'
    });

    assert.equal(created.name, 'Ali Khan');
    assert.equal(created.email, 'ali@example.com');
    assert.ok(created.id);

    const list = await requestJson(port, 'GET', '/api/employees');
    assert.ok(Array.isArray(list));
    assert.ok(list.some((employee) => employee.id === created.id));

    const updated = await requestJson(port, 'PUT', `/api/employees/${created.id}`, {
      ...created,
      salary: 55000,
      city: 'Lahore'
    });
    assert.equal(updated.salary, 55000);
    assert.equal(updated.city, 'Lahore');

    const removed = await requestJson(port, 'DELETE', `/api/employees/${created.id}`);
    assert.equal(removed.deleted, true);
  } finally {
    serverProcess.kill('SIGTERM');
  }
});
