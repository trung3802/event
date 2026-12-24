-- ============================================================================
-- HE THONG VONG QUAY MAY MAN TET - MYSQL 8.0+ (TOI UU 3 BANG + ANTI-CHEAT)
-- ============================================================================
SET NAMES utf8mb4;
SET FOREIGN_KEY_CHECKS = 0;

DROP TABLE IF EXISTS draw_logs;
DROP TABLE IF EXISTS draw_sessions;
DROP TABLE IF EXISTS employees;

-- ----------------------------------------------------------------------------
-- BANG 1: NHAN VIEN + TRANG THAI LOC + KET QUA TRUNG + PHAT QUA + ROW HASH
-- ----------------------------------------------------------------------------
CREATE TABLE employees (
  emp_id VARCHAR(30) PRIMARY KEY COMMENT 'Giu nguyen so 0 dau (VD: 080232)',
  full_name VARCHAR(120) NOT NULL,
  group_code ENUM('PRO_A', 'PRO_B', 'CCD_IDL', 'NE') NOT NULL,
  manager_name VARCHAR(80) NULL COMMENT 'Quan doc (bat buoc voi PRO_A, PRO_B)',
  section VARCHAR(80) NULL COMMENT 'Chuyen / Bo phan',
  seniority DECIMAL(4,1) NOT NULL DEFAULT 0.0 COMMENT 'Tham nien (nam)',
  shift_raw VARCHAR(30) NULL COMMENT 'Ca goc trong Excel (C1, C2, WH2, BDC1, C50...)',
  shift_bucket ENUM('C1', 'C2', 'ALL') NOT NULL DEFAULT 'ALL',
  is_ml TINYINT(1) NOT NULL DEFAULT 0 COMMENT '1 = Nghi sinh (loai toan cuc)',
  is_active TINYINT(1) NOT NULL DEFAULT 1 COMMENT '0 = Nghi viec / bi huy quay bu',
  last_year_prize TINYINT NOT NULL DEFAULT 0 COMMENT '0: chua trung, 1/2/3: giai to, 4: KK',

  -- Chot 30% KK nam ngoai bang seed co dinh
  kk_eligible TINYINT(1) NOT NULL DEFAULT 0,
  exclude_reason VARCHAR(60) NULL COMMENT 'ML | BIG_LAST_YEAR | KK_70_DROPPED | INACTIVE',

  -- Ket qua trung nam nay (NULL = chua trung -> chan tuyet doi trung 2 lan)
  won_prize_code TINYINT NULL COMMENT '1: Nhat, 2: Nhi, 3: Ba, 4: KK',
  won_gift_name VARCHAR(100) NULL COMMENT 'Ten qua cu the (My Hao Hao / Gao 5kg / Cay nuoc...)',
  won_session_id INT NULL,
  won_batch_no INT NULL,
  won_at DATETIME NULL,

  -- Ban phat qua
  claim_status ENUM('UNCLAIMED', 'CLAIMED') NULL,
  claimed_at DATETIME NULL,
  claimed_by VARCHAR(80) NULL,

  -- Chong sua tay DB: HMAC-SHA256 cua (emp_id|won_prize_code|won_gift_name|won_session_id|won_batch_no)
  row_hash VARCHAR(64) NULL,

  INDEX idx_draw_pool (group_code, manager_name, shift_bucket, is_active, is_ml, won_prize_code, kk_eligible),
  INDEX idx_won_summary (won_prize_code, won_gift_name, claim_status),
  INDEX idx_won_session (won_session_id, won_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ----------------------------------------------------------------------------
-- BANG 2: CAC PHIEN QUAY THEO NGAY / NHOM / QUAN DOC / CA / HANG GIAI
-- ----------------------------------------------------------------------------
CREATE TABLE draw_sessions (
  id INT AUTO_INCREMENT PRIMARY KEY,
  session_code VARCHAR(60) NOT NULL UNIQUE,
  event_date DATE NOT NULL,
  venue VARCHAR(60) NULL COMMENT 'Xuong | Nha hang | Canteen',
  group_code ENUM('PRO_A', 'PRO_B', 'CCD_IDL', 'NE') NOT NULL,
  manager_name VARCHAR(80) NULL,
  shift_bucket ENUM('ALL', 'C1', 'C2') NOT NULL DEFAULT 'ALL',
  prize_code TINYINT NOT NULL COMMENT '1: Nhat, 2: Nhi, 3: Ba, 4: KK',
  prize_name VARCHAR(50) NOT NULL,
  min_seniority DECIMAL(4,1) NOT NULL DEFAULT 0.0,
  target_qty INT NOT NULL,
  drawn_qty INT NOT NULL DEFAULT 0,
  batch_size INT NOT NULL DEFAULT 1 COMMENT 'KK: 10 nguoi/luot, Giai 1/2/3: 1 nguoi/luot',
  fixed_gift_name VARCHAR(100) NULL COMMENT 'NULL voi KK (random PER_PERSON My/Gao)',
  status ENUM('PENDING', 'IN_PROGRESS', 'COMPLETED', 'LOCKED') NOT NULL DEFAULT 'PENDING',
  sort_order INT NOT NULL DEFAULT 1,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

  INDEX idx_session_filter (event_date, group_code, prize_code, manager_name, shift_bucket)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ----------------------------------------------------------------------------
-- BANG 3: AUDIT LOG CO HASH CHAIN SHA-256 CHONG SUA / XOA LOG
-- ----------------------------------------------------------------------------
CREATE TABLE draw_logs (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  action ENUM(
    'IMPORT',
    'FREEZE_POOL',
    'GENERATE_SESSIONS',
    'DRAW',
    'VOID',
    'CLAIM',
    'CONFIG',
    'AUTH_FAIL',
    'INTEGRITY_CHECK',
    'SECURITY_ALERT'
  ) NOT NULL,
  session_id INT NULL,
  emp_id VARCHAR(30) NULL,
  actor VARCHAR(80) NOT NULL DEFAULT 'SYSTEM',
  ip_address VARCHAR(64) NULL,
  note VARCHAR(255) NULL,
  payload JSON NULL,
  prev_hash VARCHAR(64) NOT NULL,
  curr_hash VARCHAR(64) NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,

  INDEX idx_log_action (action, created_at),
  INDEX idx_log_emp (emp_id),
  INDEX idx_log_session (session_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

SET FOREIGN_KEY_CHECKS = 1;
