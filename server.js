const express = require('express');
const path = require('path');
const cors = require('cors');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const mysql = require('mysql2/promise');
require('dotenv').config();

const app = express();
const port = process.env.PORT || 5000;
const jwtSecret = process.env.JWT_SECRET || 'luxehaus-dev-secret';
const memoryUsers = [];
const memoryEmployees = [];
let pool = null;
let dbReady = false;

app.use(cors());
app.use(express.json());
app.use(express.static(__dirname));

function createPool() {
  if (!process.env.DB_HOST || !process.env.DB_USER || !process.env.DB_NAME) {
    return null;
  }

  return mysql.createPool({
    host: process.env.DB_HOST,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0
  });
}

async function initDB() {
  pool = createPool();

  if (!pool) {
    console.log('No MySQL config found. Using in-memory user store.');
    return;
  }

  try {
    const connection = await pool.getConnection();
    await connection.query(`
      CREATE TABLE IF NOT EXISTS users (
        id INT AUTO_INCREMENT PRIMARY KEY,
        name VARCHAR(100) NOT NULL,
        email VARCHAR(100) NOT NULL UNIQUE,
        password VARCHAR(255) NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);
    connection.release();
    dbReady = true;
    console.log('Database ready');
  } catch (error) {
    dbReady = false;
    pool = null;
    console.warn('DB init error, falling back to in-memory store:', error.message);
  }
}

function generateToken(user) {
  return jwt.sign({ id: user.id, email: user.email, name: user.name }, jwtSecret, { expiresIn: '7d' });
}

function getSafeUser(user) {
  return { id: user.id, name: user.name, email: user.email };
}

async function createUserInStore(userData) {
  const hashedPassword = await bcrypt.hash(userData.password, 10);
  const user = {
    id: Date.now(),
    name: userData.name,
    email: userData.email.toLowerCase(),
    password: hashedPassword
  };
  memoryUsers.push(user);
  return user;
}

async function findUserByEmail(email) {
  if (dbReady && pool) {
    const [rows] = await pool.execute('SELECT * FROM users WHERE email = ?', [email.toLowerCase()]);
    return rows[0] || null;
  }

  return memoryUsers.find((user) => user.email === email.toLowerCase()) || null;
}

async function updateUserPassword(email, newPassword) {
  const hashedPassword = await bcrypt.hash(newPassword, 10);

  if (dbReady && pool) {
    const [result] = await pool.execute('UPDATE users SET password = ? WHERE email = ?', [hashedPassword, email.toLowerCase()]);
    return result.affectedRows > 0;
  }

  const user = memoryUsers.find((entry) => entry.email === email.toLowerCase());
  if (!user) {
    return false;
  }

  user.password = hashedPassword;
  return true;
}

app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

app.get('/api/health', (req, res) => {
  res.json({ ok: true, message: 'LuxeHaus backend is running' });
});

app.get('/api/employees', (req, res) => {
  res.json(memoryEmployees);
});

app.post('/api/employees', (req, res) => {
  const { name, age, email, salary, city } = req.body;

  if (!name || !email) {
    return res.status(400).json({ message: 'Name and email are required' });
  }

  const employee = {
    id: Date.now(),
    name,
    age: Number(age) || null,
    email,
    salary: Number(salary) || null,
    city: city || ''
  };

  memoryEmployees.push(employee);
  res.status(201).json(employee);
});

app.put('/api/employees/:id', (req, res) => {
  const employeeId = Number(req.params.id);
  const index = memoryEmployees.findIndex((employee) => employee.id === employeeId);

  if (index === -1) {
    return res.status(404).json({ message: 'Employee not found' });
  }

  const { name, age, email, salary, city } = req.body;
  memoryEmployees[index] = {
    ...memoryEmployees[index],
    ...(name !== undefined ? { name } : {}),
    ...(age !== undefined ? { age: Number(age) || null } : {}),
    ...(email !== undefined ? { email } : {}),
    ...(salary !== undefined ? { salary: Number(salary) || null } : {}),
    ...(city !== undefined ? { city } : {})
  };

  res.json(memoryEmployees[index]);
});

app.delete('/api/employees/:id', (req, res) => {
  const employeeId = Number(req.params.id);
  const initialLength = memoryEmployees.length;
  const filtered = memoryEmployees.filter((employee) => employee.id !== employeeId);

  if (filtered.length === initialLength) {
    return res.status(404).json({ message: 'Employee not found' });
  }

  memoryEmployees.length = 0;
  filtered.forEach((employee) => memoryEmployees.push(employee));
  res.json({ deleted: true });
});

app.post('/api/register', async (req, res) => {
  try {
    const { name, email, password } = req.body;

    if (!name || !email || !password) {
      return res.status(400).json({ message: 'All fields are required' });
    }

    const normalizedEmail = email.toLowerCase();
    const existingUser = await findUserByEmail(normalizedEmail);
    if (existingUser) {
      return res.status(409).json({ message: 'Email already exists' });
    }

    if (dbReady && pool) {
      const hashedPassword = await bcrypt.hash(password, 10);
      const [result] = await pool.execute(
        'INSERT INTO users (name, email, password) VALUES (?, ?, ?)',
        [name, normalizedEmail, hashedPassword]
      );

      const user = { id: result.insertId, name, email: normalizedEmail };
      return res.status(201).json({
        message: 'User registered successfully',
        token: generateToken(user),
        user
      });
    }

    const user = await createUserInStore({ name, email: normalizedEmail, password });
    const safeUser = getSafeUser(user);
    return res.status(201).json({
      message: 'User registered successfully',
      token: generateToken(safeUser),
      user: safeUser
    });
  } catch (error) {
    res.status(500).json({ message: 'Registration failed', error: error.message });
  }
});

app.post('/api/login', async (req, res) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({ message: 'Email and password are required' });
    }

    const user = await findUserByEmail(email);
    if (!user) {
      return res.status(401).json({ message: 'Invalid email or password' });
    }

    const isValid = await bcrypt.compare(password, user.password);
    if (!isValid) {
      return res.status(401).json({ message: 'Invalid email or password' });
    }

    const safeUser = getSafeUser(user);
    res.json({
      message: 'Login successful',
      token: generateToken(safeUser),
      user: safeUser
    });
  } catch (error) {
    res.status(500).json({ message: 'Login failed', error: error.message });
  }
});

app.post('/api/reset-password', async (req, res) => {
  try {
    const { email, newPassword } = req.body;

    if (!email || !newPassword) {
      return res.status(400).json({ message: 'Email and new password are required' });
    }

    const updated = await updateUserPassword(email, newPassword);
    if (!updated) {
      return res.status(404).json({ message: 'No account found with that email' });
    }

    res.json({ message: 'Password reset successfully' });
  } catch (error) {
    res.status(500).json({ message: 'Password reset failed', error: error.message });
  }
});

app.get('/api/profile', async (req, res) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader) return res.status(401).json({ message: 'No token provided' });

    const token = authHeader.split(' ')[1];
    const decoded = jwt.verify(token, jwtSecret);

    if (dbReady && pool) {
      const [rows] = await pool.execute('SELECT id, name, email FROM users WHERE id = ?', [decoded.id]);
      if (rows.length === 0) return res.status(404).json({ message: 'User not found' });
      return res.json({ user: rows[0] });
    }

    const user = memoryUsers.find((entry) => entry.id === decoded.id || entry.email === decoded.email);
    if (!user) return res.status(404).json({ message: 'User not found' });

    return res.json({ user: getSafeUser(user) });
  } catch (error) {
    res.status(401).json({ message: 'Invalid token' });
  }
});

app.listen(port, async () => {
  await initDB();
  console.log(`Server running on http://localhost:${port}`);
});
