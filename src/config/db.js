const { Pool } = require('pg');
const { env } = require('./env');

const isLocalDb =
  env.DATABASE_URL.includes('localhost') || env.DATABASE_URL.includes('127.0.0.1');
const hasExplicitSslMode = /[?&]sslmode=/i.test(env.DATABASE_URL);

const poolConfig = {
  connectionString: env.DATABASE_URL,
  max: 15,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000,
};

if (!isLocalDb && !hasExplicitSslMode) {
  poolConfig.ssl = { rejectUnauthorized: true };
}

const pool = new Pool(poolConfig);

pool.on('error', (err) => {
  console.error('Unexpected PostgreSQL pool error:', err.message);
});

const query = (text, params) => pool.query(text, params);

const withTransaction = async (fn) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
};

const connectDB = async () => {
  const client = await pool.connect();
  try {
    await client.query('SELECT 1');
    console.log('PostgreSQL connected successfully');
  } finally {
    client.release();
  }
};

module.exports = { pool, query, withTransaction, connectDB };
