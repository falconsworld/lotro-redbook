-- The shared "redbook" account: protected like falcon's (every permission, nobody can change, turn off or delete it),
-- and the only account allowed a password shorter than 8 characters. Its starting password is "redbook". The server
-- gives it every permission at start-up. Only the database can take the exemption or the protection away.
ALTER TABLE users ADD COLUMN password_exempt BOOLEAN NOT NULL DEFAULT false;

UPDATE users SET protected = true, password_exempt = true,
  password_hash = 'scrypt$0jZfdnxXgKU+HBv859c7fQ==$heoB9GKBNjKPy9YYNXxJvkTPAkbKHknsG4eNIr9PiyAmJWk8btM1LaVt1YCzFqy8/Rpp5SOVUj/fua1Td1fIUg==',
  disabled = false, status = 'active'
WHERE lower(username) = 'redbook';

INSERT INTO users (username, password_hash, permissions, protected, password_exempt)
SELECT 'redbook', 'scrypt$0jZfdnxXgKU+HBv859c7fQ==$heoB9GKBNjKPy9YYNXxJvkTPAkbKHknsG4eNIr9PiyAmJWk8btM1LaVt1YCzFqy8/Rpp5SOVUj/fua1Td1fIUg==',
  '{}', true, true
WHERE NOT EXISTS (SELECT 1 FROM users WHERE lower(username) = 'redbook');
