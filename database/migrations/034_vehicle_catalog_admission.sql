-- =====================================================================
-- ZÉNITH TAXI — CATÁLOGO DE VEHÍCULOS Y ADMISIÓN (FASE 1: PRIMA)
-- Especificación: "Zénith Taxi: catálogo de vehículos y admisión (v1)".
--
-- Solo AGREGA tablas y ajustes. No cambia ninguna tabla existente.
-- El despacho (dispatch.service.ts) no se toca: al aprobar una unidad, el
-- servidor copia los datos a driver_profiles y driver_taxi_checklist, que
-- es lo único que el despacho lee.
--
-- Numerada 034 porque la rama correcciones/simulador ya usa 032 y 033.
-- No depende de esas dos: se puede aplicar antes o después.
-- =====================================================================

-- 1) Categorías comerciales. "La categoría no se compra: se demuestra."
CREATE TABLE IF NOT EXISTS vehicle_categories (
  code                      VARCHAR(20)  NOT NULL,
  name                      VARCHAR(60)  NOT NULL,
  description               VARCHAR(255) NULL,
  rank_order                TINYINT      NOT NULL,              -- PRIMA 1, MAGNA 2, AUREA 3 (compatibilidad hacia abajo)
  status                    ENUM('ACTIVE','RESERVED','INACTIVE') NOT NULL DEFAULT 'INACTIVE',
  min_model_year            SMALLINT     NULL,                  -- NULL = sin mínimo comercial (lo define Kike)
  min_seats                 TINYINT      NULL,
  min_doors                 TINYINT      NULL,
  body_types                JSON         NULL,                  -- ["SEDAN","HATCHBACK",...]; NULL = todas
  required_equipment        JSON         NULL,                  -- ["aire_acondicionado",...]
  inspection_interval_days  SMALLINT     NULL,                  -- NULL = usa vehicle_inspection_interval_days
  updated_by                VARCHAR(64)  NULL,
  created_at                DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at                DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 2) Catálogo maestro: una fila por marca + modelo + versión + rango de años.
--    Ningún modelo se aprueba por nombre: solo ACTIVE con fuente técnica.
CREATE TABLE IF NOT EXISTS vehicle_catalog (
  id                  VARCHAR(64)  NOT NULL,
  brand               VARCHAR(60)  NOT NULL,
  model               VARCHAR(60)  NOT NULL,
  version             VARCHAR(80)  NOT NULL DEFAULT '',
  year_from           SMALLINT     NULL,
  year_to             SMALLINT     NULL,
  vehicle_class       VARCHAR(10)  NULL,                        -- M1 para taxi
  powertrain          ENUM('COMBUSTION','HYBRID','ELECTRIC','OTHER') NULL,
  fuel_types          JSON         NULL,                        -- ["GNV","GLP","GASOLINA","DIESEL"]
  displacement_cc     SMALLINT     NULL,
  net_weight_kg       SMALLINT     NULL,                        -- peso neto, nunca bruto
  ev_range_km         SMALLINT     NULL,
  ev_power_kw         SMALLINT     NULL,
  doors               TINYINT      NULL,
  seats_incl_driver   TINYINT      NULL,
  body_type           ENUM('SEDAN','HATCHBACK','SUV','STATION_WAGON','MINIVAN','OTHER') NULL,
  equipment           JSON         NULL,
  candidate_category  VARCHAR(20)  NULL,
  status              ENUM('IN_EVALUATION','ACTIVE','INACTIVE','NOT_ADMITTED') NOT NULL DEFAULT 'IN_EVALUATION',
  tech_source         VARCHAR(255) NULL,                        -- obligatorio para pasar a ACTIVE
  tech_source_url     VARCHAR(500) NULL,
  verified_at         DATETIME(3)  NULL,
  verified_by         VARCHAR(64)  NULL,
  notes               TEXT         NULL,
  created_at          DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at          DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_catalog_version (brand, model, version, year_from),
  KEY ix_catalog_status (status),
  CONSTRAINT fk_catalog_category FOREIGN KEY (candidate_category) REFERENCES vehicle_categories(code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 3) Cada unidad (auto físico). Los datos técnicos salen de la TIV, no del catálogo.
CREATE TABLE IF NOT EXISTS vehicles (
  id                    VARCHAR(64)  NOT NULL,
  plate                 VARCHAR(10)  NOT NULL,                  -- mayúsculas, sin guion
  catalog_id            VARCHAR(64)  NULL,
  catalog_not_found     TINYINT(1)   NOT NULL DEFAULT 0,        -- "No encuentro mi versión": va a revisión
  brand                 VARCHAR(60)  NULL,
  model                 VARCHAR(60)  NULL,
  version               VARCHAR(80)  NULL,
  model_year            SMALLINT     NULL,
  color                 VARCHAR(30)  NULL,
  vin_last4             CHAR(4)      NULL,
  vin_encrypted         VARBINARY(255) NULL,                    -- VIN completo cifrado (VEHICLE_VIN_KEY)
  vehicle_class         VARCHAR(10)  NULL,
  powertrain            ENUM('COMBUSTION','HYBRID','ELECTRIC','OTHER') NULL,
  fuel_type             VARCHAR(20)  NULL,                      -- GNV, GLP, GASOLINA, DIESEL, ELECTRICO
  displacement_cc       SMALLINT     NULL,
  net_weight_kg         SMALLINT     NULL,
  ev_range_km           SMALLINT     NULL,
  ev_power_kw           SMALLINT     NULL,
  doors                 TINYINT      NULL,
  seats_incl_driver     TINYINT      NULL,
  mileage_km            INT          NULL,
  owner_type            ENUM('SELF','THIRD_PARTY') NOT NULL DEFAULT 'SELF',
  owner_user_id         VARCHAR(64)  NULL,
  requested_category    VARCHAR(20)  NULL,
  assigned_category     VARCHAR(20)  NULL,                      -- solo al aprobar
  -- DRAFT es interno (el conductor aún llena el asistente); los 8 estados de la especificación siguen.
  admission_status      ENUM('DRAFT','RECEIVED','IN_REVIEW','OBSERVED','INSPECTION_PENDING','APPROVED','REJECTED','SUSPENDED','EXPIRED') NOT NULL DEFAULT 'DRAFT',
  status_reason         VARCHAR(500) NULL,                      -- motivo de la última observación, rechazo o suspensión
  approval_valid_until  DATE         NULL,                      -- la menor fecha entre SOAT, revisión, TUC e inspección
  last_inspection_at    DATETIME(3)  NULL,
  next_inspection_due   DATE         NULL,
  expiry_warned_for     DATE         NULL,                      -- evita repetir el aviso de vencimiento
  submitted_at          DATETIME(3)  NULL,
  approved_at           DATETIME(3)  NULL,
  approved_by           VARCHAR(64)  NULL,
  created_by            VARCHAR(64)  NOT NULL,
  created_at            DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at            DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_vehicle_plate (plate),
  KEY ix_vehicle_status (admission_status),
  KEY ix_vehicle_valid_until (approval_valid_until),
  CONSTRAINT fk_vehicle_catalog FOREIGN KEY (catalog_id) REFERENCES vehicle_catalog(id),
  CONSTRAINT fk_vehicle_req_cat FOREIGN KEY (requested_category) REFERENCES vehicle_categories(code),
  CONSTRAINT fk_vehicle_asg_cat FOREIGN KEY (assigned_category) REFERENCES vehicle_categories(code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 4) Quién maneja qué. Un solo vehículo activo por conductor.
CREATE TABLE IF NOT EXISTS vehicle_drivers (
  vehicle_id        VARCHAR(64)  NOT NULL,
  driver_id         VARCHAR(64)  NOT NULL,
  relation          ENUM('OWNER','AUTHORIZED') NOT NULL DEFAULT 'OWNER',
  license_category  VARCHAR(10)  NULL,                          -- A-IIA o superior para TAXI
  is_active         TINYINT(1)   NOT NULL DEFAULT 1,
  linked_at         DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  unlinked_at       DATETIME(3)  NULL,
  PRIMARY KEY (vehicle_id, driver_id),
  KEY ix_vdriver_driver (driver_id, is_active),
  CONSTRAINT fk_vdriver_vehicle FOREIGN KEY (vehicle_id) REFERENCES vehicles(id) ON DELETE CASCADE,
  CONSTRAINT fk_vdriver_user FOREIGN KEY (driver_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 5) Documentos de la unidad. Al renovar no se borra el anterior (superseded_by).
CREATE TABLE IF NOT EXISTS vehicle_documents (
  id             VARCHAR(64)  NOT NULL,
  vehicle_id     VARCHAR(64)  NOT NULL,
  doc_type       ENUM('TIV','SOAT','CITV','TUC','TECH_SHEET','OWNER_AUTH','OTHER') NOT NULL,
  doc_number     VARCHAR(40)  NULL,
  issued_at      DATE         NULL,
  expires_at     DATE         NULL,                             -- obligatorio en SOAT, CITV y TUC
  file_path      VARCHAR(255) NOT NULL,                         -- relativo a uploads/driver-docs (privado)
  sha256         CHAR(64)     NULL,
  status         ENUM('PENDING','VALID','OBSERVED','REJECTED','EXPIRED') NOT NULL DEFAULT 'PENDING',
  review_note    VARCHAR(255) NULL,
  reviewed_by    VARCHAR(64)  NULL,
  reviewed_at    DATETIME(3)  NULL,
  superseded_by  VARCHAR(64)  NULL,
  uploaded_by    VARCHAR(64)  NOT NULL,
  created_at     DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY ix_vdoc_vehicle (vehicle_id, doc_type, superseded_by),
  KEY ix_vdoc_expiry (expires_at),
  CONSTRAINT fk_vdoc_vehicle FOREIGN KEY (vehicle_id) REFERENCES vehicles(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 6) Inspecciones (de ingreso, periódicas y extraordinarias).
CREATE TABLE IF NOT EXISTS vehicle_inspections (
  id              VARCHAR(64)  NOT NULL,
  vehicle_id      VARCHAR(64)  NOT NULL,
  kind            ENUM('ADMISSION','PERIODIC','EXTRAORDINARY') NOT NULL DEFAULT 'ADMISSION',
  mode            ENUM('PHYSICAL','PHOTO') NOT NULL DEFAULT 'PHYSICAL',
  reason          VARCHAR(255) NULL,                            -- obligatorio si es EXTRAORDINARY
  inspector_id    VARCHAR(64)  NOT NULL,
  status          ENUM('SCHEDULED','IN_PROGRESS','SUBMITTED','CLOSED') NOT NULL DEFAULT 'SCHEDULED',
  recommendation  ENUM('APPROVE','OBSERVE','REJECT') NULL,
  odometer_km     INT          NULL,
  notes           TEXT         NULL,
  scheduled_for   DATETIME(3)  NULL,
  started_at      DATETIME(3)  NULL,
  submitted_at    DATETIME(3)  NULL,
  created_by      VARCHAR(64)  NOT NULL,
  created_at      DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY ix_vinsp_vehicle (vehicle_id, created_at),
  KEY ix_vinsp_inspector (inspector_id, status),
  CONSTRAINT fk_vinsp_vehicle FOREIGN KEY (vehicle_id) REFERENCES vehicles(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 7) Ítems de cada inspección: los 18 de la especificación + 2 legales del RNV art. 25.
CREATE TABLE IF NOT EXISTS vehicle_inspection_items (
  inspection_id  VARCHAR(64)  NOT NULL,
  item_key       VARCHAR(40)  NOT NULL,
  result         ENUM('APPROVED','OBSERVED','REJECTED','NOT_APPLICABLE') NULL,
  comment        VARCHAR(255) NULL,
  photo_path     VARCHAR(255) NULL,
  updated_at     DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (inspection_id, item_key),
  CONSTRAINT fk_vitem_inspection FOREIGN KEY (inspection_id) REFERENCES vehicle_inspections(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 8) Fotos de la unidad: las 8 obligatorias de la postulación y las de cada inspección.
CREATE TABLE IF NOT EXISTS vehicle_photos (
  id             VARCHAR(64)  NOT NULL,
  vehicle_id     VARCHAR(64)  NOT NULL,
  inspection_id  VARCHAR(64)  NULL,
  slot           ENUM('FRONT','REAR','LEFT','RIGHT','DASHBOARD','FRONT_SEATS','REAR_SEATS','TRUNK') NOT NULL,
  file_path      VARCHAR(255) NOT NULL,
  captured_at    DATETIME(3)  NULL,                             -- hora de la toma enviada por la app
  source         ENUM('CAMERA','GALLERY') NOT NULL DEFAULT 'GALLERY',
  sha256         CHAR(64)     NOT NULL,
  is_current     TINYINT(1)   NOT NULL DEFAULT 1,
  uploaded_by    VARCHAR(64)  NOT NULL,
  created_at     DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY ix_vphoto_vehicle (vehicle_id, slot, is_current),
  KEY ix_vphoto_sha (sha256),
  CONSTRAINT fk_vphoto_vehicle FOREIGN KEY (vehicle_id) REFERENCES vehicles(id) ON DELETE CASCADE,
  CONSTRAINT fk_vphoto_inspection FOREIGN KEY (inspection_id) REFERENCES vehicle_inspections(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 9) Historial de admisión. Nunca se edita ni se borra.
CREATE TABLE IF NOT EXISTS vehicle_admission_events (
  id           BIGINT       NOT NULL AUTO_INCREMENT,
  vehicle_id   VARCHAR(64)  NOT NULL,
  from_status  VARCHAR(20)  NULL,
  to_status    VARCHAR(20)  NOT NULL,
  category     VARCHAR(20)  NULL,
  actor_id     VARCHAR(64)  NULL,                               -- NULL = sistema
  actor_role   VARCHAR(20)  NOT NULL,                           -- ADMIN, REVIEWER, INSPECTOR, DRIVER, SYSTEM
  reason       VARCHAR(500) NULL,
  evidence     JSON         NULL,
  created_at   DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY ix_vevent_vehicle (vehicle_id, created_at),
  CONSTRAINT fk_vevent_vehicle FOREIGN KEY (vehicle_id) REFERENCES vehicles(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 10) Permisos del personal (inspector, revisor, editor del catálogo). Un admin lo puede todo.
CREATE TABLE IF NOT EXISTS staff_roles (
  user_id      VARCHAR(64)  NOT NULL,
  role         ENUM('INSPECTOR','REVIEWER','CATALOG_EDITOR') NOT NULL,
  can_approve  TINYINT(1)   NOT NULL DEFAULT 0,
  granted_by   VARCHAR(64)  NOT NULL,
  granted_at   DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  revoked_at   DATETIME(3)  NULL,
  PRIMARY KEY (user_id, role),
  CONSTRAINT fk_staff_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Categorías. Fase 1: solo PRIMA recibe postulaciones. MAGNA se activa desde el panel
-- cuando Kike defina sus mínimos. AUREA queda reservada.
INSERT IGNORE INTO vehicle_categories (code, name, description, rank_order, status, body_types) VALUES
  ('PRIMA', 'PRIMA', 'Taxi formal, seguro y confiable para el viaje diario.', 1, 'ACTIVE', NULL),
  ('MAGNA', 'MAGNA', 'Mayor espacio y comodidad. Mínimos pendientes de definir.', 2, 'INACTIVE', NULL),
  ('AUREA', 'AUREA', 'Reservada para una etapa posterior.', 3, 'RESERVED', NULL);

-- Catálogo inicial: la lista de Kike. Ninguno trae datos técnicos inventados; todos
-- quedan IN_EVALUATION hasta cargar su ficha por versión y año, con fuente.
INSERT IGNORE INTO vehicle_catalog (id, brand, model, version, year_from, year_to, candidate_category, status, notes) VALUES
  ('cat-toyota-etios-15',       'Toyota',     'Etios',          '1.5',     NULL, NULL, 'PRIMA', 'IN_EVALUATION', 'Verificar peso neto por versión: auto chico, confirmar que llega a 1,000 kg.'),
  ('cat-kia-soluto-14',         'Kia',        'Soluto',         '1.4',     NULL, NULL, 'PRIMA', 'IN_EVALUATION', 'Verificar peso neto y cilindrada exacta por versión.'),
  ('cat-chery-arrizo5pro-15',   'Chery',      'Arrizo 5 Pro',   '1.5',     NULL, NULL, 'PRIMA', 'IN_EVALUATION', 'Falta ficha técnica completa.'),
  ('cat-vw-jetta-2023',         'Volkswagen', 'Jetta',          '',        2023, 2023, 'MAGNA', 'IN_EVALUATION', 'Falta versión y motor.'),
  ('cat-nissan-kicks-2023',     'Nissan',     'Kicks',          '',        2023, 2023, 'MAGNA', 'IN_EVALUATION', 'Falta versión; SUV pequeño, confirmar espacio para MAGNA.'),
  ('cat-toyota-corollacross-20','Toyota',     'Corolla Cross',  '2.0',     NULL, NULL, 'MAGNA', 'IN_EVALUATION', 'Falta versión (gasolina o híbrida).'),
  ('cat-hyundai-tucson-2023',   'Hyundai',    'Tucson',         '',        2023, 2023, 'MAGNA', 'IN_EVALUATION', 'Falta versión y motor.'),
  ('cat-subaru-forester-2024',  'Subaru',     'Forester',       '',        2024, 2024, 'MAGNA', 'IN_EVALUATION', 'Sujeto a versión, según la especificación de Kike.'),
  ('cat-toyota-4runner-2023',   'Toyota',     '4Runner',        '',        2023, 2023, 'MAGNA', 'IN_EVALUATION', 'Sujeto a evaluación, según la especificación de Kike.'),
  ('cat-audi-q7-2015',          'Audi',       'Q7',             '',        2015, 2015, NULL,    'NOT_ADMITTED',  'No admitido según la especificación de Kike. Motivo pendiente de anotar.');

-- Ajustes nuevos (editables desde el panel, sin programar).
INSERT IGNORE INTO app_settings (setting_key, setting_value, description) VALUES
  ('vehicle_inspection_interval_days',   '90',   'Días entre inspecciones ordinarias de una unidad TAXI'),
  ('vehicle_expiry_warning_days',        '15',   'Días antes de un vencimiento en que se avisa al conductor'),
  ('vehicle_photo_max_age_hours',        '72',   'Antigüedad máxima de una foto de postulación (horas)'),
  ('vehicle_legal_min_net_weight_kg',    '1000', 'RNV art. 25: peso neto mínimo del taxi (kg)'),
  ('vehicle_legal_min_displacement_cc',  '1250', 'RNV art. 25: cilindrada mínima, motor térmico (cm3)'),
  ('vehicle_legal_min_doors',            '4',    'RNV art. 25: puertas mínimas'),
  ('vehicle_legal_min_ev_range_km',      '200',  'RNV art. 25: autonomía mínima de un eléctrico (km)'),
  ('vehicle_legal_min_ev_power_kw',      '80',   'RNV art. 25: potencia mínima de un eléctrico (kW), alternativa a la autonomía');

INSERT IGNORE INTO schema_migrations (version) VALUES ('034_vehicle_catalog_admission');
