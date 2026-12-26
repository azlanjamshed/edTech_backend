const fs = require('fs');
const path = require('path');
const { pool } = require('../config/db');

const runMigrations = async () => {
  const schemaPath = path.join(__dirname, 'schema.sql');
  const sql = fs.readFileSync(schemaPath, 'utf8');
  console.log('Running database schema migration...');
  await pool.query(sql);
  console.log('Database schema is up to date (users, pdf_products, orders, enrollments, download_logs).');
};

if (require.main === module) {
  runMigrations()
    .then(async () => {
      await pool.end();
      process.exit(0);
    })
    .catch(async (err) => {
      console.error('Migration failed:', err.message);
      await pool.end();
      process.exit(1);
    });
}

module.exports = { runMigrations };
