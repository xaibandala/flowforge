-- Runs once, when the MySQL volume is first created.
-- Separate database for integration tests so they never touch development data.
CREATE DATABASE IF NOT EXISTS flowforge_test CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
GRANT ALL PRIVILEGES ON flowforge_test.* TO 'flowforge'@'%';
-- Prisma Migrate needs to create a temporary shadow database during `migrate dev`.
GRANT CREATE, ALTER, DROP, REFERENCES ON *.* TO 'flowforge'@'%';
FLUSH PRIVILEGES;
