const express = require('express');
const sqlite3 = require('sqlite3').verbose();
const cors = require('cors');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3001;
const JWT_SECRET = process.env.JWT_SECRET || 'your-secret-key-change-this-in-production';

// Middleware
app.use(cors());
app.use(express.json());

// Initialize SQLite Database
const dbPath = path.join(__dirname, 'warehouse.db');
const db = new sqlite3.Database(dbPath);

// Create tables if they don't exist
db.serialize(() => {
  // Users table for authentication
  db.run(`CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE NOT NULL,
    password TEXT NOT NULL,
    role TEXT DEFAULT 'user',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);

  // Inventory items table
  db.run(`CREATE TABLE IF NOT EXISTS inventory (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    sku TEXT UNIQUE NOT NULL,
    description TEXT,
    quantity INTEGER DEFAULT 0,
    price DECIMAL(10, 2),
    category TEXT,
    location TEXT,
    minimum_stock INTEGER DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);

  // Transactions table for inventory movements
  db.run(`CREATE TABLE IF NOT EXISTS transactions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    item_id INTEGER,
    type TEXT NOT NULL, -- 'in', 'out', 'adjustment'
    quantity INTEGER NOT NULL,
    reason TEXT,
    user_id INTEGER,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (item_id) REFERENCES inventory (id),
    FOREIGN KEY (user_id) REFERENCES users (id)
  )`);

  // Create default admin user (password: admin123)
  const hashedPassword = bcrypt.hashSync('admin123', 10);
  db.run(`INSERT OR IGNORE INTO users (username, password, role) VALUES (?, ?, ?)`, 
    ['admin', hashedPassword, 'admin']);
});

// Middleware to verify JWT token
const authenticateToken = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];

  if (!token) {
    return res.status(401).json({ error: 'Access token required' });
  }

  jwt.verify(token, JWT_SECRET, (err, user) => {
    if (err) {
      return res.status(403).json({ error: 'Invalid or expired token' });
    }
    req.user = user;
    next();
  });
};

// Authentication Routes
app.post('/api/login', (req, res) => {
  const { username, password } = req.body;

  if (!username || !password) {
    return res.status(400).json({ error: 'Username and password required' });
  }

  db.get('SELECT * FROM users WHERE username = ?', [username], (err, user) => {
    if (err) {
      return res.status(500).json({ error: 'Database error' });
    }

    if (!user || !bcrypt.compareSync(password, user.password)) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    const token = jwt.sign(
      { id: user.id, username: user.username, role: user.role },
      JWT_SECRET,
      { expiresIn: '24h' }
    );

    res.json({
      token,
      user: {
        id: user.id,
        username: user.username,
        role: user.role
      }
    });
  });
});

// Inventory Routes
app.get('/api/inventory', authenticateToken, (req, res) => {
  const { search, category, lowStock } = req.query;
  let query = 'SELECT * FROM inventory WHERE 1=1';
  const params = [];

  if (search) {
    query += ' AND (name LIKE ? OR sku LIKE ? OR description LIKE ?)';
    params.push(`%${search}%`, `%${search}%`, `%${search}%`);
  }

  if (category) {
    query += ' AND category = ?';
    params.push(category);
  }

  if (lowStock === 'true') {
    query += ' AND quantity <= minimum_stock';
  }

  query += ' ORDER BY updated_at DESC';

  db.all(query, params, (err, rows) => {
    if (err) {
      return res.status(500).json({ error: 'Database error' });
    }
    res.json(rows);
  });
});

app.post('/api/inventory', authenticateToken, (req, res) => {
  const { name, sku, description, quantity, price, category, location, minimum_stock } = req.body;

  if (!name || !sku) {
    return res.status(400).json({ error: 'Name and SKU are required' });
  }

  const query = `INSERT INTO inventory (name, sku, description, quantity, price, category, location, minimum_stock, updated_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`;

  db.run(query, [name, sku, description, quantity || 0, price, category, location, minimum_stock || 0], function(err) {
    if (err) {
      if (err.code === 'SQLITE_CONSTRAINT') {
        return res.status(400).json({ error: 'SKU already exists' });
      }
      return res.status(500).json({ error: 'Database error' });
    }

    // Log the transaction
    db.run('INSERT INTO transactions (item_id, type, quantity, reason, user_id) VALUES (?, ?, ?, ?, ?)',
      [this.lastID, 'in', quantity || 0, 'Initial stock', req.user.id]);

    res.status(201).json({ id: this.lastID, message: 'Item added successfully' });
  });
});

app.put('/api/inventory/:id', authenticateToken, (req, res) => {
  const { id } = req.params;
  const { name, sku, description, quantity, price, category, location, minimum_stock } = req.body;

  if (!name || !sku) {
    return res.status(400).json({ error: 'Name and SKU are required' });
  }

  // Get current quantity for transaction logging
  db.get('SELECT quantity FROM inventory WHERE id = ?', [id], (err, currentItem) => {
    if (err) {
      return res.status(500).json({ error: 'Database error' });
    }

    if (!currentItem) {
      return res.status(404).json({ error: 'Item not found' });
    }

    const query = `UPDATE inventory SET name = ?, sku = ?, description = ?, quantity = ?, 
                   price = ?, category = ?, location = ?, minimum_stock = ?, updated_at = CURRENT_TIMESTAMP
                   WHERE id = ?`;

    db.run(query, [name, sku, description, quantity, price, category, location, minimum_stock, id], function(err) {
      if (err) {
        if (err.code === 'SQLITE_CONSTRAINT') {
          return res.status(400).json({ error: 'SKU already exists' });
        }
        return res.status(500).json({ error: 'Database error' });
      }

      if (this.changes === 0) {
        return res.status(404).json({ error: 'Item not found' });
      }

      // Log quantity change if different
      if (currentItem.quantity !== quantity) {
        const quantityDiff = quantity - currentItem.quantity;
        const transactionType = quantityDiff > 0 ? 'in' : 'out';
        
        db.run('INSERT INTO transactions (item_id, type, quantity, reason, user_id) VALUES (?, ?, ?, ?, ?)',
          [id, transactionType, Math.abs(quantityDiff), 'Manual adjustment', req.user.id]);
      }

      res.json({ message: 'Item updated successfully' });
    });
  });
});

app.delete('/api/inventory/:id', authenticateToken, (req, res) => {
  const { id } = req.params;

  db.run('DELETE FROM inventory WHERE id = ?', [id], function(err) {
    if (err) {
      return res.status(500).json({ error: 'Database error' });
    }

    if (this.changes === 0) {
      return res.status(404).json({ error: 'Item not found' });
    }

    // Delete related transactions
    db.run('DELETE FROM transactions WHERE item_id = ?', [id]);

    res.json({ message: 'Item deleted successfully' });
  });
});

// Stock Movement Routes
app.post('/api/inventory/:id/adjust', authenticateToken, (req, res) => {
  const { id } = req.params;
  const { quantity, reason } = req.body;

  if (typeof quantity !== 'number') {
    return res.status(400).json({ error: 'Quantity must be a number' });
  }

  db.get('SELECT * FROM inventory WHERE id = ?', [id], (err, item) => {
    if (err) {
      return res.status(500).json({ error: 'Database error' });
    }

    if (!item) {
      return res.status(404).json({ error: 'Item not found' });
    }

    const newQuantity = Math.max(0, item.quantity + quantity);
    const transactionType = quantity > 0 ? 'in' : 'out';

    db.run('UPDATE inventory SET quantity = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', 
      [newQuantity, id], function(err) {
      if (err) {
        return res.status(500).json({ error: 'Database error' });
      }

      // Log the transaction
      db.run('INSERT INTO transactions (item_id, type, quantity, reason, user_id) VALUES (?, ?, ?, ?, ?)',
        [id, transactionType, Math.abs(quantity), reason || 'Stock adjustment', req.user.id]);

      res.json({ 
        message: 'Stock adjusted successfully', 
        newQuantity,
        adjustment: quantity 
      });
    });
  });
});

// Transaction History
app.get('/api/transactions', authenticateToken, (req, res) => {
  const { item_id, limit = 50 } = req.query;
  let query = `SELECT t.*, i.name as item_name, i.sku, u.username 
               FROM transactions t
               LEFT JOIN inventory i ON t.item_id = i.id
               LEFT JOIN users u ON t.user_id = u.id
               WHERE 1=1`;
  const params = [];

  if (item_id) {
    query += ' AND t.item_id = ?';
    params.push(item_id);
  }

  query += ' ORDER BY t.created_at DESC LIMIT ?';
  params.push(parseInt(limit));

  db.all(query, params, (err, rows) => {
    if (err) {
      return res.status(500).json({ error: 'Database error' });
    }
    res.json(rows);
  });
});

// Dashboard Statistics
app.get('/api/dashboard', authenticateToken, (req, res) => {
  const stats = {};

  // Get total items
  db.get('SELECT COUNT(*) as total FROM inventory', (err, result) => {
    if (err) return res.status(500).json({ error: 'Database error' });
    stats.totalItems = result.total;

    // Get low stock items
    db.get('SELECT COUNT(*) as lowStock FROM inventory WHERE quantity <= minimum_stock', (err, result) => {
      if (err) return res.status(500).json({ error: 'Database error' });
      stats.lowStock = result.lowStock;

      // Get total value
      db.get('SELECT SUM(quantity * price) as totalValue FROM inventory', (err, result) => {
        if (err) return res.status(500).json({ error: 'Database error' });
        stats.totalValue = result.totalValue || 0;

        // Get recent transactions count
        db.get('SELECT COUNT(*) as recentTransactions FROM transactions WHERE created_at > datetime("now", "-7 days")', (err, result) => {
          if (err) return res.status(500).json({ error: 'Database error' });
          stats.recentTransactions = result.recentTransactions;

          res.json(stats);
        });
      });
    });
  });
});

// Health check
app.get('/api/health', (req, res) => {
  res.json({ status: 'OK', timestamp: new Date().toISOString() });
});

// Error handling middleware
app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(500).json({ error: 'Something went wrong!' });
});

// Start server
app.listen(PORT, () => {
  console.log(`Warehouse Management Server running on port ${PORT}`);
  console.log(`Default admin credentials: username=admin, password=admin123`);
});

// Graceful shutdown
process.on('SIGINT', () => {
  console.log('\nShutting down gracefully...');
  db.close((err) => {
    if (err) {
      console.error(err.message);
    }
    console.log('Database connection closed.');
    process.exit(0);
  });
});