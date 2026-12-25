// server.js (Backend único: MariaDB + Socket.io + APIs)
const path = require("path");
const fs = require("fs");
require("dotenv").config({ path: path.join(__dirname, ".env") });
console.log("🔥 SERVER NUEVO CARGADO:", __filename);

const os = require("os");
const express = require("express");
const http = require("http");
const cors = require("cors");
const mysql = require("mysql2/promise");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { Server } = require("socket.io");
const webpush = require("web-push");

// ===== AUTO-INCREMENT VERSION =====
(function autoIncrementVersion() {
  // Solo auto-incrementar en tu máquina de desarrollo (Windows).
  // En el VPS (Linux) no se autoincrementa, así Git no detectará cambios locales en producción.
  if (process.platform !== "win32") {
    console.log("ℹ️ Entorno de producción (VPS Linux) detectado. Omitiendo auto-incremento de versión.");
    return;
  }
  // Forzar bump con BUMP_VERSION=1 (útil para limpiar caches en prod dev sin cambios de código).
  const forceBump = process.env.BUMP_VERSION === "1";

  try {
    const crypto = require("crypto");
    const jsonPath = path.join(__dirname, "../version.json");
    const swPath = path.join(__dirname, "../sw.js");
    const indexPath = path.join(__dirname, "../index.html");
    const hashPath = path.join(__dirname, "../.versionhash");

    // Archivos cuyo contenido define "hay una nueva versión que repartir".
    const trackedFiles = [
      "../sw.js",
      "../app.js",
      "../styles.css",
      "../index.html",
      "../app.webmanifest",
      "../Admin.html",
      "../EditarRegistros.html",
      "../Reportes.html",
      "../Inspeccion.html",
      "../Decorada.html"
    ];

    // Calcula hash SHA-256 de los archivos rastreados.
    const currentHash = crypto.createHash("sha256");
    for (const rel of trackedFiles) {
      const p = path.join(__dirname, rel);
      if (fs.existsSync(p)) {
        currentHash.update(fs.readFileSync(p));
      }
    }
    const currentHashHex = currentHash.digest("hex");

    // Lee el hash previo si existe.
    let lastHash = "";
    if (fs.existsSync(hashPath)) {
      try { lastHash = fs.readFileSync(hashPath, "utf8").trim(); } catch {}
    }

    // Si el código no cambió y no se forzó el bump, no hacemos nada.
    if (!forceBump && lastHash && lastHash === currentHashHex && fs.existsSync(jsonPath)) {
      console.log("ℹ️ Sin cambios de código desde el último bump. No se incrementa la versión.");
      return;
    }

    let major = 1;
    let minor = 3;
    let build = 6;

    if (fs.existsSync(jsonPath)) {
      try {
        const data = JSON.parse(fs.readFileSync(jsonPath, "utf8"));
        major = data.major !== undefined ? data.major : major;
        minor = data.minor !== undefined ? data.minor : minor;
        build = data.build !== undefined ? Number(data.build) + 1 : build;
      } catch (e) {
        console.warn("⚠️ Error parseando version.json, usando defaults:", e);
      }
    }

    // Guardar version.json
    fs.writeFileSync(jsonPath, JSON.stringify({ major, minor, build }, null, 2), "utf8");
    // Guardar hash para el próximo arranque.
    fs.writeFileSync(hashPath, currentHashHex, "utf8");
    const vStr = `${major}.${minor}.${build}`;
    console.log(`📦 VERSION AUTO-INCREMENTADA A: v${vStr}${forceBump ? " (forzado por BUMP_VERSION=1)" : ""}`);

    // Modificar sw.js
    if (fs.existsSync(swPath)) {
      let swContent = fs.readFileSync(swPath, "utf8");
      swContent = swContent.replace(/const CACHE_NAME = "[^"]+";/g, `const CACHE_NAME = "hk-cache-v${vStr}";`);
      fs.writeFileSync(swPath, swContent, "utf8");
      console.log(`✅ sw.js actualizado con CACHE_NAME "hk-cache-v${vStr}"`);
    }

    // Modificar index.html
    if (fs.existsSync(indexPath)) {
      let indexContent = fs.readFileSync(indexPath, "utf8");
      // Reemplazar la referencia de app.js en script
      indexContent = indexContent.replace(/app\.js\?v=[a-zA-Z0-9\._-]+/g, `app.js?v=${vStr}`);
      // Reemplazar la referencia de styles.css
      indexContent = indexContent.replace(/styles\.css\?v=[a-zA-Z0-9\._-]+/g, `styles.css?v=${vStr}`);
      // Reemplazar la referencia de sw.js en la url (deshabilitado: swUrl es estático para evitar bucles)
      // indexContent = indexContent.replace(/sw\.js\?v=[a-zA-Z0-9\._-]+/g, `sw.js?v=hk-v${vStr}`);
      // Reemplazar el texto visible de la versión en el pie de página
      indexContent = indexContent.replace(/v[0-9]+\.[0-9]+\.[0-9]+ \| Created By - Carlos S/g, `v${vStr} | Created By - Carlos S`);
      fs.writeFileSync(indexPath, indexContent, "utf8");
      console.log(`✅ index.html actualizado con versión "v${vStr}"`);
    }
    // Modificar app.js
    const appPath = path.join(__dirname, "../app.js");
    if (fs.existsSync(appPath)) {
      let appContent = fs.readFileSync(appPath, "utf8");
      appContent = appContent.replace(/window\.APP_VERSION = "[^"]+";/g, `window.APP_VERSION = "${vStr}";`);
      fs.writeFileSync(appPath, appContent, "utf8");
      console.log(`✅ app.js actualizado con window.APP_VERSION "${vStr}"`);
    }
  } catch (err) {
    console.error("❌ Error en auto-incremento de versiones:", err);
  }
})();

// ===== VAPID Keys (Push Notifications) =====
const VAPID_PUBLIC_KEY = process.env.VAPID_PUBLIC_KEY || "BBNU_k9XBvfFRjyb-J6o4pWRtkBjT4jIeecqU9XoNPk5-fzEhlK_wC-d0AlUr8gBoTZ2wQQ4O57mjZ8idcB5yFI";
const VAPID_PRIVATE_KEY = process.env.VAPID_PRIVATE_KEY || "n5Zb8cj0nuMVkfaHs8jqC0n1i8R7uaBgn0q-K_V7g4U";
const VAPID_SUBJECT = process.env.VAPID_SUBJECT || "mailto:admin@habitaciones.local";

webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);

const app = express();
app.get("/api/whoami", (req, res) => res.json({ ok: true, file: __filename }));

app.use(express.json({ limit: "2mb" }));

const server = http.createServer(app);

// ===== ENV =====
const PORT = Number(process.env.PORT || 3000);
const HOST = "0.0.0.0";

// MariaDB
const DB_HOST = process.env.DB_HOST || "192.168.10.2";
const DB_USER = process.env.DB_USER || "hk_user";
const DB_PASS = process.env.DB_PASS || "";
const DB_NAME = process.env.DB_NAME || "bdinscamareria";
const DB_PORT = Number(process.env.DB_PORT || 3306);

// Monday
const MONDAY_TOKEN = process.env.MONDAY_TOKEN || "";
const MONDAY_BOARD_ID = Number(process.env.MONDAY_BOARD_ID || 0);
const MONDAY_API = "https://api.monday.com/v2";
const JWT_SECRET = String(process.env.JWT_SECRET || "").trim();
const JWT_EXPIRES = process.env.JWT_EXPIRES || "10h";
const REQUIRE_AUTH = String(process.env.REQUIRE_AUTH || "1").trim() === "1";
const ALLOWED_ORIGINS = String(process.env.ALLOWED_ORIGINS || "")
  .split(",")
  .map((v) => v.trim())
  .filter(Boolean);

if (!JWT_SECRET) {
  console.error("JWT_SECRET no configurado.");
  process.exit(1);
}

if (!ALLOWED_ORIGINS.length) {
  console.error("ALLOWED_ORIGINS no configurado.");
  process.exit(1);
}

function isAllowedOrigin(origin) {
  if (!origin) return true;
  return ALLOWED_ORIGINS.includes(origin);
}

const corsOptions = {
  origin(origin, cb) {
    if (isAllowedOrigin(origin)) return cb(null, true);
    return cb(new Error("Origen no permitido"));
  },
  methods: ["GET", "POST", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization"]
};

app.use(cors(corsOptions));

// Servir archivos estaticos del frontend (index.html, app.js, styles.css, etc.)
app.use(express.static(path.join(__dirname, ".."), {
  maxAge: '7d',
  immutable: true,
  etag: true,
  lastModified: true,
  setHeaders: (res, filePath) => {
    const name = path.basename(filePath);
    if (name.endsWith('.html') || name === 'sw.js' || name === 'app.webmanifest') {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    }
  }
}));

const io = new Server(server, { cors: corsOptions });

// ===== CONTROL DE CONCURRENCIA DE INSPECCIÓN EN TIEMPO REAL =====
const activeInspections = new Map(); // roomKey -> { socketId, modulo_id, etiqueta, usuario, dept, startedAt }
const socketInspections = new Map(); // socketId -> Set<roomKey>

function clearActiveInspection(modulo_id, etiqueta) {
  if (!modulo_id || !etiqueta) return;
  const k = `${String(modulo_id)}::${String(etiqueta).toUpperCase()}`;
  if (activeInspections.has(k)) {
    const item = activeInspections.get(k);
    if (item && item.socketId && socketInspections.has(item.socketId)) {
      socketInspections.get(item.socketId).delete(k);
    }
    activeInspections.delete(k);
    io.emit("inspection:active_change", {
      modulo_id: String(modulo_id),
      etiqueta: String(etiqueta),
      active: false
    });
    console.log(`🔓 [LOCK LIBERADO AUTOMÁTICAMENTE] ${k}`);
  }
}


function signAccessToken(user){
  return jwt.sign(
    { id: user.id, name: user.nombre, dept: user.departamento },
    JWT_SECRET,
    { expiresIn: JWT_EXPIRES }
  );
}

function requireAuth(req, res, next){
  const auth = String(req.headers?.authorization || "");
  if (!auth.startsWith("Bearer ")) {
    return res.status(401).json({ ok:false, error:"Token requerido" });
  }
  const token = auth.slice(7).trim();
  if (!token) {
    return res.status(401).json({ ok:false, error:"Token requerido" });
  }

  try {
    req.user = jwt.verify(token, JWT_SECRET);
    return next();
  } catch (e) {
    return res.status(401).json({ ok:false, error:"Token invalido o vencido" });
  }
}

function requireAuthIfEnabled(req, res, next){
  if (!REQUIRE_AUTH) return next();
  return requireAuth(req, res, next);
}
function normalizeRole(rawDept){
  const d = String(rawDept || "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ");

  if (d === "administrador" || d === "admin") return "ADMIN";
  if (d.includes("gerencia")) return "GERENCIA";
  if (d.includes("reportes")) return "REPORTES";
  if (d.includes("ama") || d.includes("camar") || d.includes("limp") || d.includes("housekeeping")) return "AMA_LLAVES";
  return "RECEPCION";
}

// ===== STATE TRANSITION GUARD =====
// Cierra el hueco de que el server solo validaba "libre" y "mantenimiento".
// El frontend bloquea la mayoria, pero un cliente externo (curl, DevTools) podia
// mandar cualquier patch.estado y el server lo aceptaba.
// Las transiciones a "libre" se validan mas abajo con sus allowed sets especificos
// (porque dependen de role + source). Esta funcion cubre el resto.
const ESTADO_TRANSITIONS = {
  "libre->ocupado":                 { roles: ["RECEPCION", "ADMIN"] },
  "libre->repaso":                  { roles: ["RECEPCION", "ADMIN"] },
  "libre->mantenimiento":           { roles: ["RECEPCION", "AMA_LLAVES", "ADMIN"] },
  "ocupado->lista":                 { roles: ["RECEPCION", "ADMIN"] },
  "ocupada limpia->lista":          { roles: ["RECEPCION", "ADMIN"] },
  "lista->mantenimiento":           { roles: ["RECEPCION", "AMA_LLAVES", "ADMIN"] },
  // Las siguientes SOLO son validas desde el flujo de Inspeccion.html
  "lista->limpieza":                { roles: ["AMA_LLAVES", "ADMIN"], source: "inspeccion" },
  "limpieza->inspeccion":           { roles: ["AMA_LLAVES", "ADMIN"], source: "inspeccion" },
  "inspeccion->libre":              { roles: ["AMA_LLAVES", "ADMIN"], source: "inspeccion" },
  "inspeccion->ocupada limpia":     { roles: ["AMA_LLAVES", "ADMIN"], source: "inspeccion" },
};

function checkStateTransition(curEstado, newEstado, role, source) {
  const cur  = String(curEstado  || "").trim().toLowerCase();
  const next = String(newEstado || "").trim().toLowerCase();
  const src  = String(source    || "").trim().toLowerCase();

  // No-op: mismo estado, siempre OK (es un patch de meta, ej prioridad).
  if (cur === next) return { ok: true };

  // GERENCIA y REPORTES son solo lectura.
  if (role === "GERENCIA" || role === "REPORTES") {
    return { ok: false, code: 403, error: "Solo visualizacion, no podes cambiar estados." };
  }

  // ADMIN pasa por las reglas especificas de "libre" mas abajo;
  // para el resto de transiciones no listadas, ADMIN tiene super-poderes.
  if (role !== "ADMIN") {
    const key = `${cur}->${next}`;
    const rule = ESTADO_TRANSITIONS[key];
    if (!rule) {
      return { ok: false, code: 403, error: `Transicion ${cur} -> ${next} no permitida.` };
    }
    if (!rule.roles.includes(role)) {
      return { ok: false, code: 403, error: `Tu rol (${role}) no puede hacer la transicion ${cur} -> ${next}.` };
    }
    if (rule.source && src !== rule.source) {
      return { ok: false, code: 403, error: `La transicion ${cur} -> ${next} solo se permite desde el flujo de ${rule.source}.` };
    }
  }
  return { ok: true };
}

// ===== DB POOL =====
let pool;

async function initDB(){
  console.log("initDB: starting...");
  pool = mysql.createPool({
    host: DB_HOST,
    user: DB_USER,
    password: DB_PASS,
    database: DB_NAME,
    port: DB_PORT,
    waitForConnections: true,
    connectionLimit: 10,

    // ✅ CLAVE: evita que mysql2 convierta fechas por timezone
    dateStrings: true,

    // ✅ Guatemala (UTC-6). Aunque usemos dateStrings, esto ayuda si en algún punto pasan Date()
    timezone: "-06:00",
  });

  // ✅ Forzar timezone de la sesión MySQL (clave si columnas son TIMESTAMP)
  pool.on("connection", (conn) => {
    conn.query("SET time_zone = '-06:00'");
  });

  // Migración: agregar columna es_familiar si no existe
  try {
    await pool.query("ALTER TABLE inspecciones ADD COLUMN es_familiar TINYINT(1) DEFAULT 0 AFTER es_decorada");
    console.log("✅ Columna es_familiar agregada a inspecciones");
  } catch (e) {
    if (e.code !== 'ER_DUP_FIELDNAME') {
      console.warn("⚠️ No se pudo agregar es_familiar:", e.message);
    }
  }

  // Migración: agregar columna factura a camareras
  try {
    await pool.query("ALTER TABLE camareras ADD COLUMN factura TINYINT(1) DEFAULT 0 AFTER nombre");
    console.log("✅ Columna factura agregada a camareras");
  } catch (e) {
    if (e.code !== 'ER_DUP_FIELDNAME') {
      console.warn("⚠️ No se pudo agregar factura a camareras:", e.message);
    }
  }

  // Migración: crear tabla configuracion_pagos si no existe
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS configuracion_pagos (
        id INT AUTO_INCREMENT PRIMARY KEY,
        porcentaje_factura DECIMAL(5,2) NOT NULL DEFAULT 30.00,
        extra_factura_si DECIMAL(10,2) NOT NULL DEFAULT 46.00,
        extra_factura_no DECIMAL(10,2) NOT NULL DEFAULT 36.00,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);
    console.log("✅ Tabla configuracion_pagos creada/verificada");
  } catch (e) {
    console.warn("⚠️ No se pudo crear configuracion_pagos:", e.message);
  }

  // Insertar fila por defecto si la tabla esta vacia
  try {
    const [cnt] = await pool.query("SELECT COUNT(*) AS c FROM configuracion_pagos");
    if (cnt[0].c === 0) {
      await pool.query("INSERT INTO configuracion_pagos (porcentaje_factura, extra_factura_si, extra_factura_no) VALUES (30.00, 46.00, 36.00)");
      console.log("✅ Valores por defecto insertados en configuracion_pagos");
    } else {
      // Si ya existe la fila y su valor es 33.00, lo actualizamos a 30.00
      await pool.query("UPDATE configuracion_pagos SET porcentaje_factura = 30.00 WHERE porcentaje_factura = 33.00");
    }
  } catch (e) {
    console.warn("⚠️ No se pudo insertar/actualizar config por defecto:", e.message);
  }

  // Migración: agregar 'inspeccion' al ENUM de estados_habitacion.estado si no existe
  try {
    // Primero intentamos convertir a VARCHAR para evitar problemas futuros con ENUM
    await pool.query("ALTER TABLE estados_habitacion MODIFY COLUMN estado VARCHAR(40) DEFAULT 'libre'");
    console.log("✅ Columna estado migrada a VARCHAR(40) en estados_habitacion");
  } catch (e) {
    console.warn("⚠️ No se pudo migrar columna estado:", e.message);
  }

  // Migración: migrar observaciones de estados_habitacion a TEXT para evitar Data too long
  try {
    await pool.query("ALTER TABLE estados_habitacion MODIFY COLUMN observaciones TEXT");
    console.log("✅ Columna observaciones migrada a TEXT en estados_habitacion");
  } catch (e) {
    console.warn("⚠️ No se pudo migrar columna observaciones a TEXT:", e.message);
  }

  // Migración: migrar patch_json de estados_habitacion_log a TEXT
  try {
    await pool.query("ALTER TABLE estados_habitacion_log MODIFY COLUMN patch_json TEXT");
    console.log("✅ Columna patch_json migrada a TEXT en estados_habitacion_log");
  } catch (e) {
    console.warn("⚠️ No se pudo migrar columna patch_json a TEXT:", e.message);
  }

  // Migración: agregar columna precio_especial a habitaciones
  try {
    await pool.query("ALTER TABLE habitaciones ADD COLUMN precio_especial DECIMAL(10,2) DEFAULT NULL AFTER etiqueta");
    console.log("✅ Columna precio_especial agregada a habitaciones");
  } catch (e) {
    if (e.code !== 'ER_DUP_FIELDNAME') {
      console.warn("⚠️ No se pudo agregar precio_especial a habitaciones:", e.message);
    }
  }

  // Migración: crear tabla precios_especiales_habitacion (precio especial por habitacion + tipo_limpieza)
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS precios_especiales_habitacion (
        id INT AUTO_INCREMENT PRIMARY KEY,
        habitacion_id INT NOT NULL,
        tipo_limpieza_id INT NOT NULL,
        precio DECIMAL(10,2) DEFAULT NULL,
        UNIQUE KEY uq_hab_tipo (habitacion_id, tipo_limpieza_id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);
    console.log("✅ Tabla precios_especiales_habitacion creada/verificada");
  } catch (e) {
    console.warn("⚠️ No se pudo crear precios_especiales_habitacion:", e.message);
  }

  // Migración: agregar columna es_familiar a habitaciones
  try {
    await pool.query("ALTER TABLE habitaciones ADD COLUMN es_familiar TINYINT(1) DEFAULT 0 AFTER etiqueta");
    console.log("✅ Columna es_familiar agregada a habitaciones");
  } catch (e) {
    if (e.code !== 'ER_DUP_FIELDNAME') {
      console.warn("⚠️ No se pudo agregar es_familiar a habitaciones:", e.message);
    }
  }

  // Migración: agregar UNIQUE KEY (modulo_id, etiqueta) a habitaciones si no existe
  try {
    await pool.query("ALTER TABLE habitaciones ADD UNIQUE KEY uq_mod_etiq (modulo_id, etiqueta)");
    console.log("✅ UNIQUE KEY (modulo_id, etiqueta) agregada a habitaciones");
  } catch (e) {
    if (e.code !== 'ER_DUP_FIELDNAME' && e.code !== 'ER_DUP_KEYNAME') {
      console.warn("⚠️ No se pudo agregar UNIQUE KEY a habitaciones:", e.message);
    }
  }

  // Migración: agregar columna es_familiar a precios_especiales_habitacion y actualizar UNIQUE KEY
  try {
    // Primero intentamos agregar la columna
    await pool.query("ALTER TABLE precios_especiales_habitacion ADD COLUMN es_familiar TINYINT(1) DEFAULT 0 AFTER tipo_limpieza_id");
    console.log("✅ Columna es_familiar agregada a precios_especiales_habitacion");
  } catch (e) {
    if (e.code !== 'ER_DUP_FIELDNAME') {
      console.warn("⚠️ No se pudo agregar es_familiar a precios_especiales_habitacion:", e.message);
    }
  }
  // Actualizar UNIQUE KEY para incluir es_familiar
  try {
    await pool.query("ALTER TABLE precios_especiales_habitacion DROP INDEX uq_hab_tipo");
  } catch (e) { /* puede que no exista */ }
  try {
    await pool.query("ALTER TABLE precios_especiales_habitacion ADD UNIQUE KEY uq_hab_tipo_fam (habitacion_id, tipo_limpieza_id, es_familiar)");
    console.log("✅ UNIQUE KEY actualizada en precios_especiales_habitacion");
  } catch (e) {
    if (e.code !== 'ER_DUP_KEYNAME') {
      console.warn("⚠️ No se pudo actualizar UNIQUE KEY:", e.message);
    }
  }

  // Migración: eliminar tabla precios_limpieza (ya no se usa, reemplazada por precios_especiales_habitacion)
  try {
    await pool.query("DROP TABLE IF EXISTS precios_limpieza");
    console.log("✅ Tabla precios_limpieza eliminada");
  } catch (e) {
    console.warn("⚠️ No se pudo eliminar precios_limpieza:", e.message);
  }

  // Migración: crear tabla push_subscriptions
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS push_subscriptions (
        id INT AUTO_INCREMENT PRIMARY KEY,
        usuario_nombre VARCHAR(255) NOT NULL,
        usuario_dept VARCHAR(100) DEFAULT NULL,
        endpoint TEXT NOT NULL,
        auth VARCHAR(255) NOT NULL,
        p256dh VARCHAR(255) NOT NULL,
        user_agent VARCHAR(500) DEFAULT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE KEY uq_endpoint (endpoint(255))
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);
    console.log("✅ Tabla push_subscriptions creada/verificada");
  } catch (e) {
    console.warn("⚠️ No se pudo crear push_subscriptions:", e.message);
  }

  // Migration: agregar columna usuario_dept si no existe (para tablas ya creadas)
  try {
    await pool.query("ALTER TABLE push_subscriptions ADD COLUMN usuario_dept VARCHAR(100) DEFAULT NULL AFTER usuario_nombre");
    console.log("✅ Columna usuario_dept agregada a push_subscriptions");
  } catch (e) {
    if (e.code !== 'ER_DUP_FIELDNAME') {
      console.warn("⚠️ No se pudo agregar usuario_dept:", e.message);
    }
  }

  // Migration: crear tabla inspecciones_camareras si no existe (soporte multiple camareras)
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS inspecciones_camareras (
        id INT AUTO_INCREMENT PRIMARY KEY,
        inspeccion_id INT NOT NULL,
        camarera_id INT NOT NULL,
        FOREIGN KEY (inspeccion_id) REFERENCES inspecciones(id) ON DELETE CASCADE,
        FOREIGN KEY (camarera_id) REFERENCES camareras(id) ON DELETE CASCADE,
        UNIQUE KEY uq_inspeccion_camarera (inspeccion_id, camarera_id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);
    console.log("✅ Tabla inspecciones_camareras creada/verificada");

    // Migration: copiar datos existentes de inspecciones.camarera_id a inspecciones_camareras
    try {
      const [count] = await pool.query("SELECT COUNT(*) AS c FROM inspecciones_camareras");
      if (count[0].c === 0) {
        await pool.query(`
          INSERT IGNORE INTO inspecciones_camareras (inspeccion_id, camarera_id)
          SELECT id, camarera_id FROM inspecciones WHERE camarera_id IS NOT NULL
        `);
        console.log("✅ Datos de camareras migrados a inspecciones_camareras");
      }
    } catch (e) {
      console.warn("⚠️ No se pudieron migrar datos de camareras:", e.message);
    }
  } catch (e) {
    console.warn("⚠️ No se pudo crear inspecciones_camareras:", e.message);
  }

  // Migration: agregar columnas rectificado y motivo_rectificacion a inspecciones
  try {
    await pool.query("ALTER TABLE inspecciones ADD COLUMN rectificado TINYINT(1) DEFAULT 0 AFTER es_familiar");
    console.log("✅ Columna rectificado agregada a inspecciones");
  } catch (e) {
    if (e.code !== 'ER_DUP_FIELDNAME') {
      console.warn("⚠️ No se pudo agregar rectificado:", e.message);
    }
  }
  try {
    await pool.query("ALTER TABLE inspecciones ADD COLUMN motivo_rectificacion TEXT DEFAULT NULL AFTER rectificado");
    console.log("✅ Columna motivo_rectificacion agregada a inspecciones");
  } catch (e) {
    if (e.code !== 'ER_DUP_FIELDNAME') {
      console.warn("⚠️ No se pudo agregar motivo_rectificacion:", e.message);
    }
  }

  // Migration: agregar columna hora_listo_limpieza a estados_habitacion (para medir tiempo de respuesta del ama de llaves)
  try {
    await pool.query("ALTER TABLE estados_habitacion ADD COLUMN hora_listo_limpieza DATETIME DEFAULT NULL AFTER inicio_limpieza");
    console.log("✅ Columna hora_listo_limpieza agregada a estados_habitacion");
  } catch (e) {
    if (e.code !== 'ER_DUP_FIELDNAME') {
      console.warn("⚠️ No se pudo agregar hora_listo_limpieza:", e.message);
    }
  }

  // Migration: agregar columna hora_listo_limpieza a inspecciones (valor congelado al momento de guardar)
  try {
    await pool.query("ALTER TABLE inspecciones ADD COLUMN hora_listo_limpieza DATETIME DEFAULT NULL AFTER hora_checklist");
    console.log("✅ Columna hora_listo_limpieza agregada a inspecciones");
  } catch (e) {
    if (e.code !== 'ER_DUP_FIELDNAME') {
      console.warn("⚠️ No se pudo agregar hora_listo_limpieza a inspecciones:", e.message);
    }
  }

  // Backfill: copiar hora_listo_limpieza desde estados_habitacion a inspecciones existentes donde sea NULL
  try {
    const [pending] = await pool.query(`
      SELECT COUNT(*) AS c FROM inspecciones i
      JOIN habitaciones h ON h.modulo_id = i.modulo_id AND h.etiqueta = i.habitacion_etiqueta
      JOIN estados_habitacion est ON est.habitacion_id = h.id
      WHERE i.hora_listo_limpieza IS NULL AND est.hora_listo_limpieza IS NOT NULL
    `);
    if (pending[0].c > 0) {
      await pool.query(`
        UPDATE inspecciones i
        JOIN habitaciones h ON h.modulo_id = i.modulo_id AND h.etiqueta = i.habitacion_etiqueta
        JOIN estados_habitacion est ON est.habitacion_id = h.id
        SET i.hora_listo_limpieza = est.hora_listo_limpieza
        WHERE i.hora_listo_limpieza IS NULL AND est.hora_listo_limpieza IS NOT NULL
      `);
      console.log(`✅ Backfill: ${pending[0].c} inspecciones actualizadas con hora_listo_limpieza`);
    }
  } catch (e) {
    console.warn("⚠️ No se pudo hacer backfill de hora_listo_limpieza:", e.message);
  }

  await pool.query("SELECT 1");
  console.log("✅ MariaDB conectada");
}

/**
 * ✅ Convierte cualquier fecha a DATETIME Guatemala (UTC-6) sin depender de ICU/timezone del SO
 * - Si ya viene "YYYY-MM-DD HH:MM:SS" => se guarda tal cual (GT)
 * - Si viene ISO/Date => se convierte restando 6 horas al UTC
 */
function toMySQLDatetime(value){
  if (!value) return null;

  if (typeof value === "string") {
    const s = value.trim();
    if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(s)) return s;
  }

  const d = (value instanceof Date) ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return null;

  // Guatemala = UTC-6 (sin DST)
  const gtMs = d.getTime() - (6 * 60 * 60 * 1000);
  const gt = new Date(gtMs);

  const pad = (n) => String(n).padStart(2, "0");
  const YYYY = gt.getUTCFullYear();
  const MM   = pad(gt.getUTCMonth() + 1);
  const DD   = pad(gt.getUTCDate());
  const hh   = pad(gt.getUTCHours());
  const mm   = pad(gt.getUTCMinutes());
  const ss   = pad(gt.getUTCSeconds());

  return `${YYYY}-${MM}-${DD} ${hh}:${mm}:${ss}`;
}


// ===== PUSH SUBSCRIPTIONS =====

// GET /api/push/vapid-key - Devuelve la clave publica para que el frontend se suscriba
app.get("/api/push/vapid-key", (req, res) => {
  res.json({ ok: true, publicKey: VAPID_PUBLIC_KEY });
});

// POST /api/push/subscribe - Guardar suscripcion
app.post("/api/push/subscribe", requireAuthIfEnabled, async (req, res) => {
  try {
    const { usuario_nombre, usuario_dept, subscription } = req.body;
    if (!usuario_nombre || !subscription?.endpoint || !subscription?.keys?.auth || !subscription?.keys?.p256dh) {
      return res.status(400).json({ ok: false, error: "Faltan datos de suscripcion" });
    }

    // Eliminar suscripcion anterior por si cambio
    await pool.query("DELETE FROM push_subscriptions WHERE endpoint=?", [subscription.endpoint]);

    await pool.query(
      "INSERT INTO push_subscriptions (usuario_nombre, usuario_dept, endpoint, auth, p256dh, user_agent) VALUES (?,?,?,?,?,?)",
      [usuario_nombre, usuario_dept || null, subscription.endpoint, subscription.keys.auth, subscription.keys.p256dh, req.headers['user-agent'] || null]
    );

    res.json({ ok: true });
  } catch (e) {
    console.error("Error guardando suscripcion push:", e);
    res.status(500).json({ ok: false, error: "Error interno" });
  }
});

// POST /api/push/unsubscribe - Eliminar suscripcion (logout)
app.post("/api/push/unsubscribe", requireAuthIfEnabled, async (req, res) => {
  try {
    const { endpoint } = req.body;
    if (!endpoint) return res.status(400).json({ ok: false, error: "Falta endpoint" });
    await pool.query("DELETE FROM push_subscriptions WHERE endpoint=?", [endpoint]);
    res.json({ ok: true });
  } catch (e) {
    console.error("Error eliminando suscripcion:", e);
    res.status(500).json({ ok: false, error: "Error interno" });
  }
});

// ===== VERSION =====
const APP_BUILD_TIME = new Date().toISOString();

app.get("/api/version", (req, res) => {
  let version = "1.0.0";
  try {
    const verData = JSON.parse(fs.readFileSync(path.join(__dirname, "../version.json"), "utf8"));
    version = `${verData.major}.${verData.minor}.${verData.build}`;
  } catch (err) {}
  res.json({ ok: true, version, buildTime: APP_BUILD_TIME });
});

// ===== HEALTH =====
app.get("/", (req,res)=> res.send("OK. Backend Habitaciones. Usa /health o /api/modules"));
app.get("/health", (req,res)=> res.json({ ok:true, service:"hk-sync", port:PORT }));
app.get("/api/health", (req,res)=> res.json({ ok:true, service:"hk-sync", port:PORT }));
app.get("/api/time", (req,res)=> {
  res.json({ ok: true, serverMs: Date.now(), serverIso: new Date().toISOString() });
});

// ===== USERS / LOGIN =====

app.post("/api/users/create", requireAuthIfEnabled, async (req,res)=>{
  try{
    const nombre = String(req.body?.nombre || "").trim();
    const departamento = String(req.body?.departamento || "").trim();
    const clave = String(req.body?.clave || "");

    if(!nombre || !departamento || !clave){
      return res.status(400).json({ ok:false, error:"Faltan datos" });
    }
    if (clave.length < 4) {
      return res.status(400).json({ ok:false, error:"La clave es muy corta" });
    }

    const [exist] = await pool.query("SELECT id FROM usuarios WHERE nombre=? LIMIT 1", [nombre]);
    if (exist.length) {
      return res.status(409).json({ ok:false, error:"El usuario ya existe" });
    }

    const hash = await bcrypt.hash(clave, 10);
    const [r] = await pool.query(
      "INSERT INTO usuarios (nombre, departamento, clave) VALUES (?,?,?)",
      [nombre, departamento, hash]
    );

    res.json({ ok:true, id: r.insertId });
  }catch(e){
    res.status(500).json({ ok:false, error: "Error interno del servidor" });
  }
});

app.get("/api/users", async (req,res)=>{
  try{
    const [rows] = await pool.query("SELECT id, nombre, departamento FROM usuarios ORDER BY nombre");
    res.json({ ok:true, data: rows });
  }catch(e){
    res.status(500).json({ ok:false, error: "Error interno del servidor" });
  }
});

// GET /api/amas-llaves - lista de amas de llaves (inspectores únicos de inspecciones)
app.get("/api/amas-llaves", requireAuthIfEnabled, async (req,res)=>{
  try{
    const [rows] = await pool.query(`
      SELECT DISTINCT inspector_nombre AS nombre
      FROM inspecciones
      WHERE inspector_nombre IS NOT NULL AND inspector_nombre != ''
      ORDER BY inspector_nombre
    `);
    res.json({ ok:true, data: rows });
  }catch(e){
    res.status(500).json({ ok:false, error: "Error interno del servidor" });
  }
});

app.post("/api/users/update", requireAuthIfEnabled, async (req,res)=>{
  try{
    const id = Number(req.body?.id);
    if(!id) return res.status(400).json({ ok:false, error:"ID requerido" });

    const nombre = req.body?.nombre !== undefined ? String(req.body.nombre).trim() : null;
    const departamento = req.body?.departamento !== undefined ? String(req.body.departamento).trim() : null;

    const sets = [];
    const params = [];
    if (nombre !== null && nombre !== '') { sets.push("nombre=?"); params.push(nombre); }
    if (departamento !== null && departamento !== '') { sets.push("departamento=?"); params.push(departamento); }

    if (!sets.length) return res.status(400).json({ ok:false, error:"Sin campos para actualizar" });

    params.push(id);
    await pool.query(`UPDATE usuarios SET ${sets.join(", ")} WHERE id=?`, params);
    res.json({ ok:true });
  }catch(e){
    if(e.code === 'ER_DUP_ENTRY') return res.status(409).json({ ok:false, error:"Ya existe un usuario con ese nombre" });
    res.status(500).json({ ok:false, error: "Error interno del servidor" });
  }
});

app.post("/api/users/delete", requireAuthIfEnabled, async (req,res)=>{
  try{
    const id = Number(req.body?.id);
    if(!id) return res.status(400).json({ ok:false, error:"ID requerido" });
    await pool.query("DELETE FROM usuarios WHERE id=?", [id]);
    res.json({ ok:true });
  }catch(e){
    res.status(500).json({ ok:false, error: "Error interno del servidor" });
  }
});

app.post("/api/login", async (req,res)=>{
  try{
    const nombre = String(req.body?.nombre || "").trim();
    const clave = String(req.body?.clave || "").trim();
    if(!nombre || !clave) return res.status(400).json({ ok:false, error:"Faltan credenciales" });

    const [rows] = await pool.query(
      "SELECT id, nombre, departamento, clave FROM usuarios WHERE nombre=? LIMIT 1",
      [nombre]
    );

    if(!rows.length) return res.status(401).json({ ok:false, error:"Credenciales inválidas" });

    const u = rows[0];
    const stored = String(u.clave || "");
    let ok = false;
    if (stored.startsWith("$2a$") || stored.startsWith("$2b$") || stored.startsWith("$2y$")) {
      ok = await bcrypt.compare(clave, stored);
    } else {
      ok = stored === clave;
    }

    if(!ok) return res.status(401).json({ ok:false, error:"Credenciales inválidas" });

    const token = signAccessToken(u);
    res.json({
      ok:true,
      token,
      expiresIn: JWT_EXPIRES,
      user: { id:u.id, name:u.nombre, dept:u.departamento }
    });
  }catch(e){
    res.status(500).json({ ok:false, error: "Error interno del servidor" });
  }
});

// ===== MODULES =====
app.get("/api/modules", requireAuthIfEnabled, async (req,res)=>{
  try{
    const [rows] = await pool.query("SELECT id, descripcion FROM modulos ORDER BY id");
    res.json({ ok:true, data: rows });
  }catch(e){
    res.status(500).json({ ok:false, error: "Error interno del servidor" });
  }
});

// ===== MODULOS CRUD =====
app.post("/api/modulos/create", requireAuthIfEnabled, async (req,res)=>{
  try{
    let id = String(req.body?.id || "").trim().toUpperCase().replace(/\s+/g, "");
    const descripcion = String(req.body?.descripcion || "").trim().replace(/\s+/g, " ");
    if(!id || !descripcion) return res.status(400).json({ ok:false, error:"ID y descripcion requeridos" });
    const [dup] = await pool.query("SELECT id FROM modulos WHERE id=?", [id]);
    if(dup.length) return res.status(409).json({ ok:false, error:`El modulo "${id}" ya existe` });
    await pool.query("INSERT INTO modulos (id, descripcion) VALUES (?,?)", [id, descripcion]);
    res.json({ ok:true });
  }catch(e){
    if(e.code === 'ER_DUP_ENTRY') return res.status(409).json({ ok:false, error:"El ID del modulo ya existe" });
    res.status(500).json({ ok:false, error: "Error interno del servidor" });
  }
});

app.post("/api/modulos/update", requireAuthIfEnabled, async (req,res)=>{
  try{
    const id = String(req.body?.id || "").trim();
    const descripcion = String(req.body?.descripcion || "").trim();
    if(!id || !descripcion) return res.status(400).json({ ok:false, error:"Datos incompletos" });
    await pool.query("UPDATE modulos SET descripcion=? WHERE id=?", [descripcion, id]);
    res.json({ ok:true });
  }catch(e){
    res.status(500).json({ ok:false, error: "Error interno del servidor" });
  }
});

app.post("/api/modulos/delete", requireAuthIfEnabled, async (req,res)=>{
  try{
    const id = String(req.body?.id || "").trim();
    if(!id) return res.status(400).json({ ok:false, error:"ID requerido" });
    const [refs] = await pool.query("SELECT COUNT(*) AS cnt FROM inspecciones WHERE modulo_id=?", [id]);
    const count = Number(refs[0]?.cnt || 0);
    if(count > 0) {
      return res.status(409).json({
        ok: false,
        error: `No se puede eliminar: hay ${count} inspeccion${count !== 1 ? 'es' : ''} asociada${count !== 1 ? 's' : ''} a este modulo.`,
        code: "HAS_REFERENCES",
        refCount: count
      });
    }
    await pool.query("DELETE FROM habitaciones WHERE modulo_id=?", [id]);
    await pool.query("DELETE FROM modulos WHERE id=?", [id]);
    res.json({ ok:true });
  }catch(e){
    res.status(500).json({ ok:false, error: "Error interno del servidor" });
  }
});

// ===== HABITACIONES CRUD =====
app.post("/api/habitaciones/create", requireAuthIfEnabled, async (req,res)=>{
  try{
    const modulo_id = String(req.body?.modulo_id || "").trim();
    let etiqueta = String(req.body?.etiqueta || "").trim();
    const es_familiar = req.body?.es_familiar ? 1 : 0;

    if(!modulo_id) return res.status(400).json({ ok:false, error:"Modulo requerido" });
    if(!etiqueta) return res.status(400).json({ ok:false, error:"Etiqueta requerida" });

    const [r] = await pool.query(
      "INSERT INTO habitaciones (modulo_id, etiqueta, es_familiar) VALUES (?,?,?)",
      [modulo_id, etiqueta, es_familiar]
    );
    res.json({ ok:true });
  }catch(e){
    if(e.code === 'ER_DUP_ENTRY') return res.status(409).json({ ok:false, error:"Esa habitacion ya existe en ese modulo" });
    res.status(500).json({ ok:false, error: "Error interno del servidor" });
  }
});

app.post("/api/habitaciones/update", requireAuthIfEnabled, async (req,res)=>{
  try{
    const id = Number(req.body?.id);
    if(!id) return res.status(400).json({ ok:false, error:"ID requerido" });

    const etiqueta = req.body?.etiqueta !== undefined ? String(req.body.etiqueta).trim() : null;
    const es_familiar = req.body?.es_familiar !== undefined ? (req.body.es_familiar ? 1 : 0) : null;

    const sets = [];
    const params = [];
    if (etiqueta !== null) { sets.push("etiqueta=?"); params.push(etiqueta); }
    if (es_familiar !== null) { sets.push("es_familiar=?"); params.push(es_familiar); }

    if (!sets.length) return res.status(400).json({ ok:false, error:"Sin campos para actualizar" });

    params.push(id);
    await pool.query(`UPDATE habitaciones SET ${sets.join(", ")} WHERE id=?`, params);
    res.json({ ok:true });
  }catch(e){
    res.status(500).json({ ok:false, error: "Error interno del servidor" });
  }
});

app.post("/api/habitaciones/delete", requireAuthIfEnabled, async (req,res)=>{
  try{
    const id = Number(req.body?.id);
    if(!id) return res.status(400).json({ ok:false, error:"ID requerido" });
    const [hab] = await pool.query("SELECT modulo_id, etiqueta FROM habitaciones WHERE id=?", [id]);
    if(!hab.length) return res.status(404).json({ ok:false, error:"Habitacion no encontrada" });
    const { modulo_id, etiqueta } = hab[0];
    const [refs] = await pool.query(
      "SELECT COUNT(*) AS cnt FROM inspecciones WHERE modulo_id=? AND habitacion_etiqueta=?",
      [modulo_id, etiqueta]
    );
    const count = Number(refs[0]?.cnt || 0);
    if(count > 0) {
      return res.status(409).json({
        ok: false,
        error: `No se puede eliminar: hay ${count} inspeccion${count !== 1 ? 'es' : ''} asociada${count !== 1 ? 's' : ''} a esta habitacion.`,
        code: "HAS_REFERENCES",
        refCount: count
      });
    }
    await pool.query("DELETE FROM habitaciones WHERE id=?", [id]);
    res.json({ ok:true });
  }catch(e){
    res.status(500).json({ ok:false, error: "Error interno del servidor" });
  }
});



// ===== CAMARERAS =====
app.get("/api/camareras", async (req,res)=>{
  try{
    const [rows] = await pool.query("SELECT id, nombre, factura FROM camareras WHERE activo=1 ORDER BY nombre");
    res.json({ ok:true, data: rows });
  }catch(e){
    res.status(500).json({ ok:false, error: "Error interno del servidor" });
  }
});

app.post("/api/camareras/create", requireAuthIfEnabled, async (req,res)=>{
  try{
    let nombre = String(req.body?.nombre || "").trim().replace(/\s+/g, " ");
    const factura = req.body?.factura ? 1 : 0;
    if(!nombre) return res.status(400).json({ ok:false, error:"Nombre requerido" });
    const [dup] = await pool.query("SELECT id FROM camareras WHERE LOWER(nombre)=LOWER(?) AND activo=1", [nombre]);
    if(dup.length) return res.status(409).json({ ok:false, error:`Ya existe una camarera con el nombre "${nombre}"` });
    const [r] = await pool.query("INSERT INTO camareras (nombre, factura) VALUES (?,?)", [nombre, factura]);
    res.json({ ok:true, id: r.insertId });
  }catch(e){
    if(e.code === 'ER_DUP_ENTRY') return res.status(409).json({ ok:false, error:"Ya existe una camarera con ese nombre" });
    res.status(500).json({ ok:false, error: "Error interno del servidor" });
  }
});

app.post("/api/camareras/update", requireAuthIfEnabled, async (req,res)=>{
  try{
    const id = Number(req.body?.id);
    let nombre = String(req.body?.nombre || "").trim().replace(/\s+/g, " ");
    if(!id || !nombre) return res.status(400).json({ ok:false, error:"Datos incompletos" });
    const [dup] = await pool.query("SELECT id FROM camareras WHERE LOWER(nombre)=LOWER(?) AND activo=1 AND id!=?", [nombre, id]);
    if(dup.length) return res.status(409).json({ ok:false, error:`Ya existe otra camarera con el nombre "${nombre}"` });
    if (req.body?.factura !== undefined) {
      const factura = req.body.factura ? 1 : 0;
      await pool.query("UPDATE camareras SET nombre=?, factura=? WHERE id=?", [nombre, factura, id]);
    } else {
      await pool.query("UPDATE camareras SET nombre=? WHERE id=?", [nombre, id]);
    }
    res.json({ ok:true });
  }catch(e){
    res.status(500).json({ ok:false, error: "Error interno del servidor" });
  }
});

app.post("/api/camareras/delete", requireAuthIfEnabled, async (req,res)=>{
  try{
    const id = Number(req.body?.id);
    if(!id) return res.status(400).json({ ok:false, error:"ID requerido" });
    const [refs] = await pool.query("SELECT COUNT(*) AS cnt FROM inspecciones WHERE camarera_id=?", [id]);
    const count = Number(refs[0]?.cnt || 0);
    if(count > 0) {
      return res.status(409).json({
        ok: false,
        error: `No se puede eliminar: tiene ${count} inspeccion${count !== 1 ? 'es' : ''} asignada${count !== 1 ? 's' : ''}. Puedes desactivarla (se marcará como inactiva).`,
        code: "HAS_REFERENCES",
        refCount: count
      });
    }
    await pool.query("UPDATE camareras SET activo=0 WHERE id=?", [id]);
    res.json({ ok:true });
  }catch(e){
    res.status(500).json({ ok:false, error: "Error interno del servidor" });
  }
});

// ===== CONFIGURACION PAGOS =====
app.get("/api/config-pagos", async (req,res)=>{
  try{
    const [rows] = await pool.query("SELECT id, porcentaje_factura, extra_factura_si, extra_factura_no FROM configuracion_pagos LIMIT 1");
    const config = rows[0] || { porcentaje_factura: 30.00, extra_factura_si: 46.00, extra_factura_no: 36.00 };
    res.json({ ok:true, data: config });
  }catch(e){
    res.status(500).json({ ok:false, error: "Error interno del servidor" });
  }
});

app.post("/api/config-pagos/update", requireAuthIfEnabled, async (req,res)=>{
  try{
    const porcentaje_factura = Number(req.body?.porcentaje_factura);
    const extra_factura_si = Number(req.body?.extra_factura_si);
    const extra_factura_no = Number(req.body?.extra_factura_no);

    if (!Number.isFinite(porcentaje_factura) || porcentaje_factura < 0) {
      return res.status(400).json({ ok:false, error:"Porcentaje invalido" });
    }
    if (!Number.isFinite(extra_factura_si) || extra_factura_si < 0) {
      return res.status(400).json({ ok:false, error:"Extra factura si invalido" });
    }
    if (!Number.isFinite(extra_factura_no) || extra_factura_no < 0) {
      return res.status(400).json({ ok:false, error:"Extra factura no invalido" });
    }

    const [rows] = await pool.query("SELECT id FROM configuracion_pagos LIMIT 1");
    if (rows.length) {
      await pool.query(
        "UPDATE configuracion_pagos SET porcentaje_factura=?, extra_factura_si=?, extra_factura_no=? WHERE id=?",
        [porcentaje_factura, extra_factura_si, extra_factura_no, rows[0].id]
      );
    } else {
      await pool.query(
        "INSERT INTO configuracion_pagos (porcentaje_factura, extra_factura_si, extra_factura_no) VALUES (?,?,?)",
        [porcentaje_factura, extra_factura_si, extra_factura_no]
      );
    }
    res.json({ ok:true });
  }catch(e){
    res.status(500).json({ ok:false, error: "Error interno del servidor" });
  }
});

// ===== CHECKLIST CATEGORIAS =====
app.get("/api/checklist/categorias", async (req,res)=>{
  try{
    const [rows] = await pool.query("SELECT id, nombre, ayuda, orden FROM checklist_categorias WHERE activo=1 ORDER BY orden");
    res.json({ ok:true, data: rows });
  }catch(e){
    res.status(500).json({ ok:false, error: "Error interno del servidor" });
  }
});

app.post("/api/checklist/categorias/create", requireAuthIfEnabled, async (req,res)=>{
  try{
    const nombre = String(req.body?.nombre || "").trim();
    const ayuda = String(req.body?.ayuda || "").trim();
    if(!nombre) return res.status(400).json({ ok:false, error:"Nombre requerido" });
    const [r] = await pool.query("INSERT INTO checklist_categorias (nombre, ayuda) VALUES (?,?)", [nombre, ayuda]);
    res.json({ ok:true, id: r.insertId });
  }catch(e){
    res.status(500).json({ ok:false, error: "Error interno del servidor" });
  }
});

app.post("/api/checklist/categorias/update", requireAuthIfEnabled, async (req,res)=>{
  try{
    const id = Number(req.body?.id);
    const nombre = String(req.body?.nombre || "").trim();
    if(!id || !nombre) return res.status(400).json({ ok:false, error:"Datos incompletos" });
    await pool.query("UPDATE checklist_categorias SET nombre=? WHERE id=?", [nombre, id]);
    res.json({ ok:true });
  }catch(e){
    res.status(500).json({ ok:false, error: "Error interno del servidor" });
  }
});

app.post("/api/checklist/categorias/delete", requireAuthIfEnabled, async (req,res)=>{
  try{
    const id = Number(req.body?.id);
    if(!id) return res.status(400).json({ ok:false, error:"ID requerido" });
    await pool.query("UPDATE checklist_categorias SET activo=0 WHERE id=?", [id]);
    res.json({ ok:true });
  }catch(e){
    res.status(500).json({ ok:false, error: "Error interno del servidor" });
  }
});

// ===== CHECKLIST ITEMS =====
app.get("/api/checklist/items", async (req,res)=>{
  try{
    const [rows] = await pool.query(`
      SELECT ci.id, ci.categoria_id, ci.nombre, ci.orden, cc.nombre AS categoria_nombre
      FROM checklist_items ci
      JOIN checklist_categorias cc ON cc.id = ci.categoria_id
      WHERE ci.activo=1 AND cc.activo=1
      ORDER BY ci.orden
    `);
    res.json({ ok:true, data: rows });
  }catch(e){
    res.status(500).json({ ok:false, error: "Error interno del servidor" });
  }
});

app.post("/api/checklist/items/create", requireAuthIfEnabled, async (req,res)=>{
  try{
    const categoria_id = Number(req.body?.categoria_id);
    const nombre = String(req.body?.nombre || "").trim();
    if(!categoria_id || !nombre) return res.status(400).json({ ok:false, error:"Datos incompletos" });
    const [r] = await pool.query("INSERT INTO checklist_items (categoria_id, nombre) VALUES (?,?)", [categoria_id, nombre]);
    res.json({ ok:true, id: r.insertId });
  }catch(e){
    res.status(500).json({ ok:false, error: "Error interno del servidor" });
  }
});

app.post("/api/checklist/items/update", requireAuthIfEnabled, async (req,res)=>{
  try{
    const id = Number(req.body?.id);
    const nombre = String(req.body?.nombre || "").trim();
    const categoria_id = req.body?.categoria_id ? Number(req.body.categoria_id) : null;
    if(!id || !nombre) return res.status(400).json({ ok:false, error:"Datos incompletos" });
    const sql = categoria_id ? "UPDATE checklist_items SET nombre=?, categoria_id=? WHERE id=?" : "UPDATE checklist_items SET nombre=? WHERE id=?";
    const params = categoria_id ? [nombre, categoria_id, id] : [nombre, id];
    await pool.query(sql, params);
    res.json({ ok:true });
  }catch(e){
    res.status(500).json({ ok:false, error: "Error interno del servidor" });
  }
});

app.post("/api/checklist/items/delete", requireAuthIfEnabled, async (req,res)=>{
  try{
    const id = Number(req.body?.id);
    if(!id) return res.status(400).json({ ok:false, error:"ID requerido" });
    await pool.query("UPDATE checklist_items SET activo=0 WHERE id=?", [id]);
    res.json({ ok:true });
  }catch(e){
    res.status(500).json({ ok:false, error: "Error interno del servidor" });
  }
});

// ===== TIPOS DE LIMPIEZA =====
app.get("/api/tipos-limpieza", async (req,res)=>{
  try{
    const [rows] = await pool.query("SELECT id, nombre FROM tipos_limpieza WHERE activo=1 ORDER BY id");
    res.json({ ok:true, data: rows });
  }catch(e){
    res.status(500).json({ ok:false, error: "Error interno del servidor" });
  }
});

app.post("/api/tipos-limpieza/create", requireAuthIfEnabled, async (req,res)=>{
  try{
    const nombre = String(req.body?.nombre || "").trim();
    if(!nombre) return res.status(400).json({ ok:false, error:"Nombre requerido" });
    const [r] = await pool.query("INSERT INTO tipos_limpieza (nombre) VALUES (?)", [nombre]);
    res.json({ ok:true, id: r.insertId });
  }catch(e){
    if(e.code === 'ER_DUP_ENTRY') return res.status(409).json({ ok:false, error:"Ya existe ese tipo de limpieza" });
    res.status(500).json({ ok:false, error: "Error interno del servidor" });
  }
});

app.post("/api/tipos-limpieza/update", requireAuthIfEnabled, async (req,res)=>{
  try{
    const id = Number(req.body?.id);
    const nombre = String(req.body?.nombre || "").trim();
    if(!id || !nombre) return res.status(400).json({ ok:false, error:"Datos incompletos" });
    await pool.query("UPDATE tipos_limpieza SET nombre=? WHERE id=?", [nombre, id]);
    res.json({ ok:true });
  }catch(e){
    res.status(500).json({ ok:false, error: "Error interno del servidor" });
  }
});

app.post("/api/tipos-limpieza/delete", requireAuthIfEnabled, async (req,res)=>{
  try{
    const id = Number(req.body?.id);
    if(!id) return res.status(400).json({ ok:false, error:"ID requerido" });
    await pool.query("UPDATE tipos_limpieza SET activo=0 WHERE id=?", [id]);
    res.json({ ok:true });
  }catch(e){
    res.status(500).json({ ok:false, error: "Error interno del servidor" });
  }
});

// ===== INSPECCIONES (LOCAL) =====
app.post("/api/inspecciones/guardar", async (req,res)=>{
  const conn = await pool.getConnection();
  try{
    const data = req.body;
    if(!data?.modulo_id || !data?.habitacion_etiqueta || !data?.fecha){
      conn.release();
      return res.status(400).json({ ok:false, error:"Faltan datos requeridos" });
    }

    // ===== SEGURO Y VALIDACIÓN ESTRICTA DE INTEGRIDAD DE DATOS =====
    if (Number(data.es_decorada) === 1 && !data.tipo_limpieza_id) {
      data.tipo_limpieza_id = 5; // Salida por defecto para decoradas manuales sin tipo
    }
    if (!Number(data.es_decorada)) {
      // 1. Validar Camarera obligatoria (máximo 3 camareras)
      const numCamareras = Array.isArray(data.camarera_ids) ? data.camarera_ids.filter(Boolean).length : (data.camarera_id ? 1 : 0);
      if (numCamareras === 0) {
        conn.release();
        return res.status(400).json({ ok: false, error: "Falta asignar la camarera responsable de la limpieza." });
      }
      if (numCamareras > 3) {
        conn.release();
        return res.status(400).json({ ok: false, error: "Solo se permite un máximo de 3 camareras por habitación." });
      }

      // 2. Validar Tiempos de Limpieza obligatorios
      if (!data.inicio_limpieza || !data.fin_limpieza) {
        conn.release();
        return res.status(400).json({ ok: false, error: "La limpieza debe tener registrados inicio y fin." });
      }

      // 3. Validar Tipo de Limpieza obligatorio (con auto-recuperación de respaldo desde estados_habitacion)
      if (!data.tipo_limpieza_id) {
        try {
          const [roomRows] = await conn.query("SELECT id FROM habitaciones WHERE modulo_id=? AND etiqueta=? LIMIT 1", [data.modulo_id, data.habitacion_etiqueta]);
          if (roomRows.length) {
            const [estRows] = await conn.query("SELECT tipo_limpieza FROM estados_habitacion WHERE habitacion_id=?", [roomRows[0].id]);
            if (estRows.length && estRows[0].tipo_limpieza) {
              const [tRows] = await conn.query("SELECT id FROM tipos_limpieza WHERE LOWER(TRIM(nombre)) = LOWER(TRIM(?)) LIMIT 1", [estRows[0].tipo_limpieza]);
              if (tRows.length) {
                data.tipo_limpieza_id = tRows[0].id;
                console.log("[INSPECCION AUTO-RESOLVE] Tipo de limpieza auto-recuperado de estados_habitacion: " + estRows[0].tipo_limpieza + " (ID: " + data.tipo_limpieza_id + ")");
              }
            }
          }
        } catch (errRec) {
          console.warn("No se pudo auto-recuperar tipo_limpieza_id:", errRec.message);
        }

        if (!data.tipo_limpieza_id) {
          conn.release();
          return res.status(400).json({ ok: false, error: "El tipo de limpieza es obligatorio para guardar la inspección." });
        }
      }

      // 4. Validar que vengan los detalles del checklist
      if (!Array.isArray(data.detalles) || !data.detalles.length) {
        conn.release();
        return res.status(400).json({ ok: false, error: "El checklist no puede enviarse vacío." });
      }
    }

    await conn.beginTransaction();

    const serverNow = toMySQLDatetime(new Date());
    let inicio = toMySQLDatetime(data.inicio_limpieza);
    let fin = toMySQLDatetime(data.fin_limpieza);
    let horaChk = toMySQLDatetime(data.hora_checklist);

    // 5. Evitar duplicados de la misma limpieza cuando dos inspectores envían el checklist al mismo tiempo
    if (!Number(data.es_decorada) && inicio) {
      const [dupRows] = await conn.query(
        `SELECT id, inspector_nombre FROM inspecciones
         WHERE modulo_id = ? AND habitacion_etiqueta = ? AND fecha = ? AND inicio_limpieza = ? AND rectificado = 0
         LIMIT 1 FOR UPDATE`,
        [data.modulo_id, data.habitacion_etiqueta, data.fecha, inicio]
      );
      if (dupRows.length) {
        await conn.rollback();
        conn.release();
        return res.status(409).json({
          ok: false,
          error: `Esta limpieza ya fue inspeccionada y registrada por ${dupRows[0].inspector_nombre || "otro inspector"} (ID #${dupRows[0].id}). No se permite duplicar el registro.`
        });
      }
    }

    // Blindaje de fecha y hora_checklist contra reloj/offset desfasado en teléfonos móviles (ej. pestaña suspendida del día anterior)
    if (!Number(data.es_decorada)) {
      const refDate = (fin || inicio || serverNow).slice(0, 10);
      if (!horaChk || (fin && horaChk < fin) || (inicio && horaChk < inicio) || horaChk.slice(0, 10) !== refDate) {
        console.warn(`[INSPECCION TIME FIX] Corrigiendo hora_checklist desfasada (${horaChk}) -> ${serverNow} para hab ${data.habitacion_etiqueta}`);
        horaChk = serverNow;
      }
      if (String(data.fecha || "").slice(0, 10) !== refDate) {
        console.warn(`[INSPECCION DATE FIX] Corrigiendo fecha desfasada (${data.fecha}) -> ${refDate} para hab ${data.habitacion_etiqueta}`);
        data.fecha = refDate;
      }
    }

    // Soportar camarera_ids (array) o camarera_id (legacy unico)
    let camareraIds = [];
    if (Array.isArray(data.camarera_ids) && data.camarera_ids.length) {
      camareraIds = data.camarera_ids.map(id => Number(id)).filter(id => id);
    } else if (data.camarera_id) {
      camareraIds = [Number(data.camarera_id)].filter(id => id);
    }
    const primaryCamareraId = camareraIds[0] || null;

    // Verificar si ya existe una inspeccion identica (misma hab, fecha, horas, inspector)
    const [existing] = await conn.query(`
      SELECT id FROM inspecciones
      WHERE modulo_id=? AND habitacion_etiqueta=? AND fecha=?
        AND ((? IS NULL AND inicio_limpieza IS NULL) OR inicio_limpieza=?)
        AND ((? IS NULL AND fin_limpieza IS NULL) OR fin_limpieza=?)
        AND inspector_nombre=?
      LIMIT 1
    `, [
      data.modulo_id, data.habitacion_etiqueta, data.fecha,
      inicio, inicio,
      fin, fin,
      data.inspector_nombre || ''
    ]);

    let inspeccion_id = null;
    let isDedup = false;

    if(existing.length){
      inspeccion_id = existing[0].id;
      isDedup = true;
      // Actualizar cabecera con los nuevos valores (importante para tipo_limpieza_id, etc.)
      const updFields = [];
      const updParams = [];
      if (data.tipo_limpieza_id) { updFields.push("tipo_limpieza_id=?"); updParams.push(Number(data.tipo_limpieza_id)); }
      if (data.camarera_id) { updFields.push("camarera_id=?"); updParams.push(Number(data.camarera_id)); }
      if (data.es_familiar !== undefined) { updFields.push("es_familiar=?"); updParams.push(data.es_familiar ? 1 : 0); }
      if (data.inspector_nombre !== undefined) { updFields.push("inspector_nombre=?"); updParams.push(String(data.inspector_nombre || '').trim()); }
      if (data.observaciones !== undefined) { updFields.push("observaciones=?"); updParams.push(String(data.observaciones || '').trim()); }
      if (updFields.length) {
        updParams.push(inspeccion_id);
        await conn.query(`UPDATE inspecciones SET ${updFields.join(", ")} WHERE id=?`, updParams);
      }
      // Reemplazar detalles (por si cambiaron estados)
      if(Array.isArray(data.detalles) && data.detalles.length){
        await conn.query("DELETE FROM inspeccion_detalles WHERE inspeccion_id=?", [inspeccion_id]);
        const validDetails = data.detalles
          .filter(d => d.item_id)
          .map(d => [inspeccion_id, d.item_id, ['CUMPLE','NO_CUMPLE','NO_APLICA'].includes(d.estado) ? d.estado : 'NO_APLICA']);
        if (validDetails.length) {
          const placeholders = validDetails.map(() => '(?,?,?)').join(',');
          await conn.query(`INSERT INTO inspeccion_detalles (inspeccion_id, item_id, estado) VALUES ${placeholders}`, validDetails.flat());
        }
      }
      // Actualizar camareras siempre (DELETE + INSERT)
      await conn.query("DELETE FROM inspecciones_camareras WHERE inspeccion_id=?", [inspeccion_id]);
      if (camareraIds.length) {
        const camPlaceholders = camareraIds.map(() => '(?,?)').join(',');
        await conn.query(`INSERT INTO inspecciones_camareras (inspeccion_id, camarera_id) VALUES ${camPlaceholders}`, camareraIds.flatMap(id => [inspeccion_id, id]));
      }
    } else {
      // Capturar hora_listo_limpieza del estado actual de la habitacion (valor congelado en el momento)
      let horaListo = null;
      try {
        const [roomRows] = await conn.query(
          "SELECT id FROM habitaciones WHERE modulo_id=? AND etiqueta=? LIMIT 1",
          [data.modulo_id, data.habitacion_etiqueta]
        );
        if (roomRows.length) {
          const [estRows] = await conn.query(
            "SELECT hora_listo_limpieza FROM estados_habitacion WHERE habitacion_id=?",
            [roomRows[0].id]
          );
          if (estRows.length && estRows[0].hora_listo_limpieza) {
            horaListo = estRows[0].hora_listo_limpieza;
          }
        }
      } catch (e) {
        console.warn("No se pudo capturar hora_listo_limpieza:", e.message);
      }

      // Resolver modulo_nombre si no se proporciono
      let moduloNombre = data.modulo_nombre;
      if (!moduloNombre) {
        try {
          const [modRow] = await conn.query("SELECT descripcion FROM modulos WHERE id=?", [data.modulo_id]);
          if (modRow.length) moduloNombre = modRow[0].descripcion;
        } catch (e) {
          console.warn("No se pudo resolver modulo_nombre:", e.message);
        }
      }

      const [header] = await conn.query(`
        INSERT INTO inspecciones
          (modulo_id, modulo_nombre, habitacion_etiqueta, fecha, camarera_id, tipo_limpieza_id,
           inspector_nombre, inspector_dept, inicio_limpieza, fin_limpieza, hora_checklist,
           hora_listo_limpieza, observaciones, es_decorada, es_familiar)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      `, [
        data.modulo_id,
        moduloNombre || '',
        data.habitacion_etiqueta,
        data.fecha,
        primaryCamareraId,
        data.tipo_limpieza_id || null,
        data.inspector_nombre || '',
        data.inspector_dept || '',
        inicio, fin, horaChk,
        horaListo,
        data.observaciones || null,
        data.es_decorada ? 1 : 0,
        data.es_familiar ? 1 : 0
      ]);

      inspeccion_id = header.insertId;

      // Guardar relacion multiple de camareras
      if (camareraIds.length) {
        const camPlaceholders = camareraIds.map(() => '(?,?)').join(',');
        await conn.query(`INSERT INTO inspecciones_camareras (inspeccion_id, camarera_id) VALUES ${camPlaceholders}`, camareraIds.flatMap(id => [inspeccion_id, id]));
      }

      if(Array.isArray(data.detalles)){
        const validDetails = data.detalles
          .filter(d => d.item_id)
          .map(d => [inspeccion_id, d.item_id, ['CUMPLE','NO_CUMPLE','NO_APLICA'].includes(d.estado) ? d.estado : 'NO_APLICA']);
        if (validDetails.length) {
          const placeholders = validDetails.map(() => '(?,?,?)').join(',');
          await conn.query(`INSERT INTO inspeccion_detalles (inspeccion_id, item_id, estado) VALUES ${placeholders}`, validDetails.flat());
        }
      }
    }

    // ✅ ACTUALIZACIÓN ATÓMICA DE LA HABITACIÓN (Liberar habitación en la misma transacción)
    const roomId = await getRoomId(data.modulo_id, data.habitacion_etiqueta, conn);
    let cur = null;
    let updatedRoom = null;
    let nextEstado = data.next_estado;

    if (roomId && !data.es_registro_manual) {
      cur = await fetchOneRoom(roomId, conn);
      const curEstado = String(cur?.estado || "").trim().toLowerCase();

      if (!nextEstado) {
        // Si es una inspeccion Decorada y la habitacion ya esta ocupada, conservamos su estado ocupado actual
        if (Number(data.es_decorada) === 1 && (curEstado === "ocupado" || curEstado === "ocupada limpia")) {
          nextEstado = cur?.estado; // "ocupado" o "ocupada limpia"
        } else if (data.tipo_limpieza_id) {
          const [tRows] = await conn.query("SELECT nombre FROM tipos_limpieza WHERE id = ?", [data.tipo_limpieza_id]);
          if (tRows.length) {
            const nameLower = String(tRows[0].nombre).toLowerCase();
            if (nameLower.includes("estadia") || nameLower.includes("quiere")) {
              nextEstado = "ocupada limpia";
            } else {
              nextEstado = "libre";
            }
          } else {
            nextEstado = "libre";
          }
        } else {
          nextEstado = "libre";
        }
      }
      
      // Validar si la transición a 'libre' / 'ocupada limpia' es válida antes de aplicarla
      const role = normalizeRole(data.inspector_dept || "");
      const fromInspeccion = true;

      // Validación idéntica a la de /api/room/update para evitar saltarse reglas
      if (nextEstado === "libre" && curEstado !== "libre") {
        if (curEstado === "inspeccion") {
          if (role !== "ADMIN" && role !== "AMA_LLAVES") {
            throw new Error("Solo el Administrador o Ama de llaves puede liberar desde inspección.");
          }
        }
        if (curEstado === "limpieza" && role !== "ADMIN" && role !== "AMA_LLAVES") {
          throw new Error("Solo Administrador o Ama de llaves puede liberar desde limpieza.");
        }
        if (role === "AMA_LLAVES") {
          const estadosPermitidos = ["mantenimiento", "inspeccion", "repaso", "limpieza"];
          if (Number(data.es_decorada) === 1) {
            estadosPermitidos.push("ocupado", "ocupada limpia");
          }
          if (!estadosPermitidos.includes(curEstado)) {
            throw new Error("Ama de llaves solo puede liberar habitaciones en MANTENIMIENTO, INSPECCIÓN, REPASO o LIMPIEZA.");
          }
        }
      }

      const patch = {
        estado: nextEstado,
        decorada: Number(data.es_decorada) === 1 ? 1 : 0,
        prioridad_limpieza: null,
        source: "inspeccion"
      };
      const normalized = normalizePatch(patch);
      await upsertEstadoByRoomId(roomId, normalized, conn);
      updatedRoom = await fetchOneRoom(roomId, conn);

      const actor = {
        id: null,
        name: data.inspector_nombre || "Sistema",
        dept: data.inspector_dept || "Ama de llaves"
      };
      await logRoomEvent({ before: cur, after: updatedRoom, patch, actor, source: "inspeccion" }, conn);
    }

    await conn.commit();
    conn.release();

    // ✅ EMITIR EVENTOS DE SOCKET Y PUSH DESPUÉS DEL COMMIT EXITOSO
    if (updatedRoom) {
      io.emit("room_update", updatedRoom);
      clearActiveInspection(data.modulo_id, data.habitacion_etiqueta);
      
      const oldEstado = cur?.estado || "";
      const newEstado = updatedRoom?.estado || "";
      if (oldEstado === "inspeccion" && newEstado === "libre") {
        sendPushToAll(
          data.modulo_id + " - " + data.habitacion_etiqueta,
          "INSPECCION COMPLETADA - Habitacion liberada",
          "./index.html"
        ).catch(() => {});
      }
    }

    res.json({ ok:true, id: inspeccion_id, dedup: isDedup });
  }catch(e){
    await conn.rollback();
    conn.release();
    console.error("Error guardando inspeccion transaccional:", e);
    res.status(500).json({ ok:false, error: e.message || "Error interno del servidor" });
  }
});

// ===== REPORTES =====

// GET /api/reportes/pagos?fecha_desde=YYYY-MM-DD&fecha_hasta=YYYY-MM-DD&camarera_id=N&modulo_id=X
app.get("/api/reportes/pagos", requireAuthIfEnabled, async (req,res)=>{
  try{
    const fecha_desde = String(req.query?.fecha_desde || "").trim();
    const fecha_hasta = String(req.query?.fecha_hasta || "").trim();
    const filtro_camarera_id = req.query?.camarera_id ? Number(req.query.camarera_id) : null;
    const modulo_id = String(req.query?.modulo_id || "").trim();

    if (!fecha_desde || !fecha_hasta) {
      return res.status(400).json({ ok:false, error:"Faltan fecha_desde y fecha_hasta" });
    }

    console.log(`[PAGOS] fecha_desde="${fecha_desde}" fecha_hasta="${fecha_hasta}"`);
    const isSameDay = fecha_desde === fecha_hasta;
    let fechaWhere;
    let queryParams;
    if (isSameDay) {
      fechaWhere = "DATE(i.fecha) = ?";
      queryParams = [fecha_desde];
    } else {
      fechaWhere = "DATE(i.fecha) >= ? AND DATE(i.fecha) <= ?";
      queryParams = [fecha_desde, fecha_hasta];
    }

    // Obtener inspecciones con sus camareras (relacion multiple)
    const sqlInspecciones = `
      SELECT
        i.id, i.modulo_nombre, i.habitacion_etiqueta,
        DATE_FORMAT(i.fecha, '%Y-%m-%d') AS fecha,
        i.inicio_limpieza, i.fin_limpieza, i.hora_checklist,
        i.es_familiar, i.observaciones,
        i.camarera_id, i.rectificado, i.motivo_rectificacion,
        i.inspector_nombre, i.inspector_dept,
        t.id AS tipo_limpieza_id, t.nombre AS tipo_nombre,
        COALESCE(det.cumplen, 0) AS cumplen,
        COALESCE(det.no_cumplen, 0) AS no_cumplen,
        COALESCE(det.no_aplica, 0) AS no_aplica,
        COALESCE(det.total_items, 0) AS total_items,
        IF(i.rectificado = 1 OR i.tipo_limpieza_id = 4, 0, COALESCE(pe.precio, 0)) AS pago_base,
        GROUP_CONCAT(DISTINCT ic.camarera_id ORDER BY ic.camarera_id) AS camareras_list,
        GROUP_CONCAT(DISTINCT cam.nombre ORDER BY cam.id) AS camareras_nombres
      FROM inspecciones i
      LEFT JOIN tipos_limpieza t ON t.id = i.tipo_limpieza_id
      LEFT JOIN habitaciones h ON h.modulo_id = i.modulo_id AND h.etiqueta = i.habitacion_etiqueta
      LEFT JOIN precios_especiales_habitacion pe ON pe.habitacion_id = h.id AND pe.tipo_limpieza_id = i.tipo_limpieza_id AND pe.es_familiar = COALESCE(i.es_familiar, 0)
      LEFT JOIN (
        SELECT inspeccion_id,
          SUM(estado = 'CUMPLE') AS cumplen,
          SUM(estado = 'NO_CUMPLE') AS no_cumplen,
          SUM(estado = 'NO_APLICA') AS no_aplica,
          COUNT(*) AS total_items
        FROM inspeccion_detalles
        GROUP BY inspeccion_id
      ) det ON det.inspeccion_id = i.id
      LEFT JOIN inspecciones_camareras ic ON ic.inspeccion_id = i.id
      LEFT JOIN camareras cam ON cam.id = ic.camarera_id
      WHERE ${fechaWhere}
        AND (? = '' OR i.modulo_id = ?)
      GROUP BY i.id
      ORDER BY i.fecha DESC, i.created_at DESC
    `;

    const [inspecciones] = await pool.query(sqlInspecciones, [...queryParams, modulo_id, modulo_id]);

    // Obtener info de camareras
    const camarerasMap = {};
    const [camarerasRows] = await pool.query("SELECT id, nombre, factura FROM camareras WHERE activo=1");
    camarerasRows.forEach(c => { camarerasMap[c.id] = c; });

    // Obtener configuracion de pagos
    let pct = 30, extraSi = 46, extraNo = 36;
    try {
      const [cfg] = await pool.query("SELECT porcentaje_factura, extra_factura_si, extra_factura_no FROM configuracion_pagos LIMIT 1");
      if (cfg.length) {
        pct = cfg[0].porcentaje_factura !== undefined ? Number(cfg[0].porcentaje_factura) : 30;
        extraSi = Number(cfg[0].extra_factura_si) || 46;
        extraNo = Number(cfg[0].extra_factura_no) || 36;
      }
    } catch (e) {}

    // Paso 1: Acumular totales diarios por camarera (validas para >6, total filas, base acumulada)
    const statsDia = {};
    inspecciones.forEach(insp => {
      if (!insp.camareras_list) return;
      let camarerasIds = String(insp.camareras_list).split(",").map(Number).filter(id => id);
      if (filtro_camarera_id) {
        camarerasIds = camarerasIds.filter(id => id === filtro_camarera_id);
      }
      if (!camarerasIds.length) return;

      const numCamareras = camarerasIds.length;
      const pagoBaseDividido = (Number(insp.pago_base) || 0) / numCamareras;
      const dia = String(insp.fecha || "").slice(0, 10);
      const isRect = Number(insp.rectificado) === 1;
      const isNoQuiere = Number(insp.tipo_limpieza_id) === 4 || /no\s*quiere/i.test(String(insp.tipo_nombre || ""));
      const esValida = !isRect && !isNoQuiere;

      camarerasIds.forEach(cid => {
        if (!statsDia[cid]) statsDia[cid] = {};
        if (!statsDia[cid][dia]) {
          statsDia[cid][dia] = { countValidas: 0, totalFilas: 0, baseTotal: 0 };
        }
        if (esValida) {
          statsDia[cid][dia].totalFilas += 1;
          statsDia[cid][dia].baseTotal += pagoBaseDividido;
          statsDia[cid][dia].countValidas += 1;
        }
      });
    });

    // Paso 2: Construir filas expandidas con prorrateo exacto diario por habitación
    const filasExpandidas = [];
    inspecciones.forEach(insp => {
      if (!insp.camareras_list) return;
      let camarerasIds = String(insp.camareras_list).split(",").map(Number).filter(id => id);
      if (filtro_camarera_id) {
        camarerasIds = camarerasIds.filter(id => id === filtro_camarera_id);
      }
      if (!camarerasIds.length) return;

      const numCamareras = camarerasIds.length;
      const pagoBaseDividido = (Number(insp.pago_base) || 0) / numCamareras;
      const dia = String(insp.fecha || "").slice(0, 10);
      const isRect = Number(insp.rectificado) === 1;
      const isNoQuiere = Number(insp.tipo_limpieza_id) === 4 || /no\s*quiere/i.test(String(insp.tipo_nombre || ""));
      const esValida = !isRect && !isNoQuiere;

      camarerasIds.forEach(cid => {
        const cam = camarerasMap[cid];
        if (!cam) return;

        const st = statsDia[cid]?.[dia] || { countValidas: 0, totalFilas: 0, baseTotal: 0 };
        const nFilas = st.totalFilas || 1;
        const countDia = st.countValidas;
        const aplicaExtra = countDia > 6;
        const facturaSI = Number(cam.factura) === 1;

        // Distribución: % aplicado directamente sobre el pago base de cada habitación; Hora extra dividida equitativamente entre las habitaciones válidas
        const extraDiaMonto = aplicaExtra ? (facturaSI ? extraSi : extraNo) : 0;

        let montoPctFila = 0;
        let montoExtraFila = 0;
        let pagoBaseFila = 0;
        let pagoFinalFila = 0;

        if (esValida) {
          montoPctFila = facturaSI ? (pagoBaseDividido * (pct / 100)) : 0;
          montoExtraFila = extraDiaMonto / nFilas;
          pagoBaseFila = pagoBaseDividido;
          pagoFinalFila = pagoBaseFila + montoPctFila + montoExtraFila;
        }

        filasExpandidas.push({
          id: insp.id,
          modulo_nombre: insp.modulo_nombre,
          habitacion_etiqueta: insp.habitacion_etiqueta,
          fecha: dia,
          inicio_limpieza: insp.inicio_limpieza,
          fin_limpieza: insp.fin_limpieza,
          hora_checklist: insp.hora_checklist,
          es_familiar: insp.es_familiar,
          observaciones: insp.observaciones,
          rectificado: insp.rectificado,
          motivo_rectificacion: insp.motivo_rectificacion,
          inspector_nombre: insp.inspector_nombre,
          inspector_dept: insp.inspector_dept,
          camarera_id: cid,
          camarera_nombre: cam.nombre,
          camarera_factura: cam.factura,
          camareras_nombres: insp.camareras_nombres || cam.nombre,
          camareras_list: insp.camareras_list,
          tipo_limpieza_id: insp.tipo_limpieza_id,
          tipo_nombre: insp.tipo_nombre,
          cumplen: insp.cumplen,
          no_cumplen: insp.no_cumplen,
          no_aplica: insp.no_aplica,
          total_items: insp.total_items,
          pago_base: Math.round(pagoBaseFila * 100) / 100,
          count_habitaciones_dia: countDia,
          total_habitaciones_dia: nFilas,
          aplica_extra: esValida ? aplicaExtra : false,
          pct_config: facturaSI ? pct : 0,
          monto_pct: Math.round(montoPctFila * 1e8) / 1e8,
          monto_extra: Math.round(montoExtraFila * 1e8) / 1e8,
          pago_final: Math.round(pagoFinalFila * 100) / 100,
          pago_final_exacto: Math.round(pagoFinalFila * 1e8) / 1e8
        });
      });
    });

    // Paso 3: Agrupar por camarera para resumen y subtotales exactos
    const grupoPagos = {};
    filasExpandidas.forEach(r => {
      const cid = r.camarera_id;
      const dia = r.fecha;
      if (!grupoPagos[cid]) {
        grupoPagos[cid] = {
          factura: Number(r.camarera_factura),
          nombre: r.camarera_nombre,
          totalBase: 0,
          totalMontoPct: 0,
          totalMontoExtra: 0,
          diasExtraCount: 0,
          diasVistos: new Set()
        };
      }
      grupoPagos[cid].totalBase += Number(r.pago_base || 0);
      grupoPagos[cid].totalMontoPct += Number(r.monto_pct || 0);
      grupoPagos[cid].totalMontoExtra += Number(r.monto_extra || 0);

      if (!grupoPagos[cid].diasVistos.has(dia)) {
        grupoPagos[cid].diasVistos.add(dia);
        const stDia = statsDia[cid]?.[dia];
        if (stDia && stDia.countValidas > 6) {
          grupoPagos[cid].diasExtraCount += 1;
        }
      }
    });

    let totalPagoFinal = 0;
    const detallePagos = {};
    const porCamarera = {};

    Object.keys(grupoPagos).forEach(cid => {
      const g = grupoPagos[cid];
      const nombre = g.nombre;
      const subTotalBase = Math.round(g.totalBase * 100) / 100;
      const subTotalPct = g.factura ? Math.round(subTotalBase * (pct / 100) * 100) / 100 : 0;
      const subTotalExtra = Math.round(g.diasExtraCount * (g.factura ? extraSi : extraNo) * 100) / 100;
      const subPagoFinal = Math.round((subTotalBase + subTotalPct + subTotalExtra) * 100) / 100;

      g.pagoFinal = subPagoFinal;
      totalPagoFinal += subPagoFinal;

      detallePagos[nombre] = {
        factura: g.factura,
        dias_extra: g.diasExtraCount,
        pct: g.factura ? pct : 0,
        monto_pct: subTotalPct,
        extra: subTotalExtra,
        pagoFinal: subPagoFinal,
        base: subTotalBase,
        count_registros: filasExpandidas.filter(r => String(r.camarera_id) === String(cid)).length
      };
      porCamarera[nombre] = subPagoFinal;
    });

    const globalOk = filasExpandidas.reduce((sum, r) => sum + (Number(r.cumplen) || 0), 0);
    const globalNo = filasExpandidas.reduce((sum, r) => sum + (Number(r.no_cumplen) || 0), 0);
    const globalNa = filasExpandidas.reduce((sum, r) => sum + (Number(r.no_aplica) || 0), 0);
    const totalPagoBase = filasExpandidas.reduce((sum, r) => sum + (Number(r.pago_base) || 0), 0);

    res.json({
      ok: true,
      data: filasExpandidas,
      resumen: {
        total_registros: filasExpandidas.length,
        total_pago: Math.round(totalPagoFinal * 100) / 100,
        total_base: Math.round(totalPagoBase * 100) / 100,
        total_ok: globalOk,
        total_no: globalNo,
        total_na: globalNa,
        detalle_pagos: detallePagos,
        por_camarera: porCamarera
      }
    });
  }catch(e){
    console.error("Error en reporte pagos:", e);
    res.status(500).json({ ok:false, error: "Error interno del servidor" });
  }
});

// GET /api/reportes/rendimiento?fecha_desde=YYYY-MM-DD&fecha_hasta=YYYY-MM-DD&camarera_id=N&ama_llaves_nombre=X
app.get("/api/reportes/rendimiento", requireAuthIfEnabled, async (req,res)=>{
  try{
    const fecha_desde = String(req.query?.fecha_desde || "").trim();
    const fecha_hasta = String(req.query?.fecha_hasta || "").trim();
    const camarera_id = req.query?.camarera_id ? Number(req.query.camarera_id) : null;
    const ama_llaves_nombre = req.query?.ama_llaves_nombre ? String(req.query.ama_llaves_nombre).trim() : null;

    if (!fecha_desde || !fecha_hasta) {
      return res.status(400).json({ ok:false, error:"Faltan fecha_desde y fecha_hasta" });
    }

    const isSameDay = fecha_desde === fecha_hasta;
    let fechaWhere;
    let queryParams;
    if (isSameDay) {
      fechaWhere = "DATE(i.fecha) = ?";
      queryParams = [fecha_desde, camarera_id, camarera_id, ama_llaves_nombre, ama_llaves_nombre];
    } else {
      fechaWhere = "DATE(i.fecha) >= ? AND DATE(i.fecha) <= ?";
      queryParams = [fecha_desde, fecha_hasta, camarera_id, camarera_id, ama_llaves_nombre, ama_llaves_nombre];
    }

    const sql = `
      SELECT
        c.id AS camarera_id,
        c.nombre AS camarera_nombre,
        COUNT(DISTINCT i.id) AS total_inspecciones,
        COALESCE(ROUND(AVG(det.pct_cumple), 1), 0) AS promedio_pct,
        COALESCE(SUM(IF(i.rectificado = 1 OR i.tipo_limpieza_id = 4, 0, COALESCE(pe.precio, 0)) / NULLIF(cnt_cams.count_camareras, 0)), 0) AS total_pago,
        COALESCE(ROUND(AVG(TIMESTAMPDIFF(MINUTE, i.inicio_limpieza, i.fin_limpieza)), 0), 0) AS promedio_minutos,
        COALESCE(ROUND(AVG(TIMESTAMPDIFF(MINUTE, i.fin_limpieza, i.hora_checklist)), 0), 0) AS promedio_inspeccion_min,
        COUNT(DISTINCT CASE WHEN cnt_cams.count_camareras > 1 THEN i.id END) AS habitaciones_compartidas,
        COALESCE(ROUND(AVG(CASE WHEN i.hora_listo_limpieza IS NOT NULL AND i.inicio_limpieza IS NOT NULL THEN TIMESTAMPDIFF(MINUTE, i.hora_listo_limpieza, i.inicio_limpieza) END), 0), 0) AS promedio_tiempo_asignacion
      FROM inspecciones i
      JOIN inspecciones_camareras ic ON ic.inspeccion_id = i.id
      JOIN camareras c ON c.id = ic.camarera_id
      LEFT JOIN habitaciones h ON h.modulo_id = i.modulo_id AND h.etiqueta = i.habitacion_etiqueta
      LEFT JOIN precios_especiales_habitacion pe ON pe.habitacion_id = h.id AND pe.tipo_limpieza_id = i.tipo_limpieza_id AND pe.es_familiar = COALESCE(i.es_familiar, 0)
      LEFT JOIN (
        SELECT inspeccion_id,
          SUM(estado = 'CUMPLE') * 100.0 / NULLIF(COUNT(*), 0) AS pct_cumple
        FROM inspeccion_detalles
        GROUP BY inspeccion_id
      ) det ON det.inspeccion_id = i.id
      LEFT JOIN (
        SELECT inspeccion_id, COUNT(*) AS count_camareras
        FROM inspecciones_camareras
        GROUP BY inspeccion_id
      ) cnt_cams ON cnt_cams.inspeccion_id = i.id
      WHERE ${fechaWhere}
        AND (? IS NULL OR ic.camarera_id = ?)
        AND (? IS NULL OR i.inspector_nombre = ?)
      GROUP BY c.id, c.nombre
      ORDER BY total_inspecciones DESC, c.nombre
    `;

    const [rows] = await pool.query(sql, queryParams);

    res.json({ ok:true, data: rows });
  }catch(e){
    console.error("Error en reporte rendimiento:", e);
    res.status(500).json({ ok:false, error: "Error interno del servidor" });
  }
});

// GET /api/reportes/rendimiento/amas?fecha_desde=YYYY-MM-DD&fecha_hasta=YYYY-MM-DD&ama_nombre=X
// Retorna rendimiento agrupado por AMA DE LLAVES (inspector)
app.get("/api/reportes/rendimiento/amas", requireAuthIfEnabled, async (req,res)=>{
  try{
    const fecha_desde = String(req.query?.fecha_desde || "").trim();
    const fecha_hasta = String(req.query?.fecha_hasta || "").trim();
    const ama_nombre = req.query?.ama_nombre ? String(req.query.ama_nombre).trim() : null;

    if (!fecha_desde || !fecha_hasta) {
      return res.status(400).json({ ok:false, error:"Faltan fecha_desde y fecha_hasta" });
    }

    const isSameDay = fecha_desde === fecha_hasta;
    let fechaWhere;
    let queryParams;
    if (isSameDay) {
      fechaWhere = "DATE(i.fecha) = ?";
      queryParams = [fecha_desde, ama_nombre, ama_nombre];
    } else {
      fechaWhere = "DATE(i.fecha) >= ? AND DATE(i.fecha) <= ?";
      queryParams = [fecha_desde, fecha_hasta, ama_nombre, ama_nombre];
    }

    const sql = `
      SELECT
        i.inspector_nombre AS ama_nombre,
        COUNT(DISTINCT i.id) AS total_inspecciones,
        COALESCE(ROUND(AVG(det.pct_cumple), 1), 0) AS promedio_pct,
        COALESCE(ROUND(AVG(TIMESTAMPDIFF(MINUTE, i.inicio_limpieza, i.fin_limpieza)), 0), 0) AS promedio_minutos,
        COALESCE(ROUND(AVG(TIMESTAMPDIFF(MINUTE, i.fin_limpieza, i.hora_checklist)), 0), 0) AS promedio_inspeccion_min,
        COUNT(DISTINCT CASE WHEN cnt_cams.count_camareras > 1 THEN i.id END) AS habitaciones_compartidas,
        COALESCE(ROUND(AVG(CASE WHEN i.hora_listo_limpieza IS NOT NULL AND i.inicio_limpieza IS NOT NULL THEN TIMESTAMPDIFF(MINUTE, i.hora_listo_limpieza, i.inicio_limpieza) END), 0), 0) AS promedio_tiempo_asignacion
      FROM inspecciones i
      LEFT JOIN habitaciones h ON h.modulo_id = i.modulo_id AND h.etiqueta = i.habitacion_etiqueta
      LEFT JOIN precios_especiales_habitacion pe ON pe.habitacion_id = h.id AND pe.tipo_limpieza_id = i.tipo_limpieza_id AND pe.es_familiar = COALESCE(i.es_familiar, 0)
      LEFT JOIN (
        SELECT inspeccion_id,
          SUM(estado = 'CUMPLE') * 100.0 / NULLIF(COUNT(*), 0) AS pct_cumple
        FROM inspeccion_detalles
        GROUP BY inspeccion_id
      ) det ON det.inspeccion_id = i.id
      LEFT JOIN (
        SELECT inspeccion_id, COUNT(*) AS count_camareras
        FROM inspecciones_camareras
        GROUP BY inspeccion_id
      ) cnt_cams ON cnt_cams.inspeccion_id = i.id
      WHERE ${fechaWhere}
        AND (? IS NULL OR i.inspector_nombre = ?)
        AND i.inspector_nombre IS NOT NULL AND i.inspector_nombre != ''
      GROUP BY i.inspector_nombre
      ORDER BY total_inspecciones DESC, i.inspector_nombre
    `;

    const [rows] = await pool.query(sql, queryParams);

    res.json({ ok:true, data: rows });
  }catch(e){
    console.error("Error en reporte rendimiento amas:", e);
    res.status(500).json({ ok:false, error: "Error interno del servidor" });
  }
});

// GET /api/reportes/rendimiento/daily?fecha_desde=YYYY-MM-DD&fecha_hasta=YYYY-MM-DD&camarera_id=N&ama_llaves_nombre=X
// Retorna desglose diario por camarera para graficas
app.get("/api/reportes/rendimiento/daily", requireAuthIfEnabled, async (req,res)=>{
  try{
    const fecha_desde = String(req.query?.fecha_desde || "").trim();
    const fecha_hasta = String(req.query?.fecha_hasta || "").trim();
    const camarera_id = req.query?.camarera_id ? Number(req.query.camarera_id) : null;
    const ama_llaves_nombre = req.query?.ama_llaves_nombre ? String(req.query.ama_llaves_nombre).trim() : null;

    if (!fecha_desde || !fecha_hasta) {
      return res.status(400).json({ ok:false, error:"Faltan fecha_desde y fecha_hasta" });
    }

    const isSameDay = fecha_desde === fecha_hasta;
    let fechaWhere;
    let queryParams;
    if (isSameDay) {
      fechaWhere = "DATE(i.fecha) = ?";
      queryParams = [fecha_desde, camarera_id, camarera_id, ama_llaves_nombre, ama_llaves_nombre];
    } else {
      fechaWhere = "DATE(i.fecha) >= ? AND DATE(i.fecha) <= ?";
      queryParams = [fecha_desde, fecha_hasta, camarera_id, camarera_id, ama_llaves_nombre, ama_llaves_nombre];
    }

    const sql = `
      SELECT
        c.id AS camarera_id,
        c.nombre AS camarera_nombre,
        i.fecha,
        COUNT(DISTINCT i.id) AS habitaciones,
        COALESCE(ROUND(AVG(det.pct_cumple), 1), 0) AS puntuacion_prom,
        COALESCE(ROUND(AVG(TIMESTAMPDIFF(MINUTE, i.inicio_limpieza, i.fin_limpieza)), 0), 0) AS tiempo_prom_min,
        COALESCE(SUM(IF(i.rectificado = 1 OR i.tipo_limpieza_id = 4, 0, COALESCE(pe.precio, 0)) / NULLIF(cnt_cams.count_camareras, 0)), 0) AS pago_total,
        COUNT(DISTINCT CASE WHEN cnt_cams.count_camareras > 1 THEN i.id END) AS habitaciones_compartidas,
        COALESCE(ROUND(AVG(CASE WHEN i.hora_listo_limpieza IS NOT NULL AND i.inicio_limpieza IS NOT NULL THEN TIMESTAMPDIFF(MINUTE, i.hora_listo_limpieza, i.inicio_limpieza) END), 0), 0) AS tiempo_asignacion_min,
        COALESCE(SUM(CASE WHEN i.hora_listo_limpieza IS NOT NULL AND i.inicio_limpieza IS NOT NULL THEN TIMESTAMPDIFF(MINUTE, i.hora_listo_limpieza, i.inicio_limpieza) END), 0) AS tiempo_asignacion_sum
      FROM inspecciones i
      JOIN inspecciones_camareras ic ON ic.inspeccion_id = i.id
      JOIN camareras c ON c.id = ic.camarera_id
      LEFT JOIN habitaciones h ON h.modulo_id = i.modulo_id AND h.etiqueta = i.habitacion_etiqueta
      LEFT JOIN precios_especiales_habitacion pe ON pe.habitacion_id = h.id AND pe.tipo_limpieza_id = i.tipo_limpieza_id AND pe.es_familiar = COALESCE(i.es_familiar, 0)
      LEFT JOIN (
        SELECT inspeccion_id,
          SUM(estado = 'CUMPLE') * 100.0 / NULLIF(COUNT(*), 0) AS pct_cumple
        FROM inspeccion_detalles
        GROUP BY inspeccion_id
      ) det ON det.inspeccion_id = i.id
      LEFT JOIN (
        SELECT inspeccion_id, COUNT(*) AS count_camareras
        FROM inspecciones_camareras
        GROUP BY inspeccion_id
      ) cnt_cams ON cnt_cams.inspeccion_id = i.id
      WHERE ${fechaWhere}
        AND (? IS NULL OR ic.camarera_id = ?)
        AND (? IS NULL OR i.inspector_nombre = ?)
      GROUP BY c.id, c.nombre, i.fecha
      ORDER BY c.nombre, i.fecha ASC
    `;

    const [rows] = await pool.query(sql, queryParams);

    // Agrupar por camarera
    const grouped = {};
    rows.forEach(r => {
      const cid = r.camarera_id;
      if (!grouped[cid]) {
        grouped[cid] = {
          camarera_id: cid,
          camarera_nombre: r.camarera_nombre,
          dias: []
        };
      }
      grouped[cid].dias.push({
        fecha: r.fecha,
        habitaciones: Number(r.habitaciones),
        habitaciones_compartidas: Number(r.habitaciones_compartidas || 0),
        puntuacion_prom: Number(r.puntuacion_prom),
        tiempo_prom_min: Number(r.tiempo_prom_min),
        pago_total: Number(r.pago_total),
        tiempo_asignacion_min: Number(r.tiempo_asignacion_min || 0),
        tiempo_asignacion_sum: Number(r.tiempo_asignacion_sum || 0)
      });
    });

    res.json({
      ok: true,
      data: Object.values(grouped)
    });
  }catch(e){
    console.error("Error en rendimiento daily:", e);
    res.status(500).json({ ok:false, error: "Error interno del servidor" });
  }
});

// GET /api/reportes/rendimiento/detalle-dias?fecha_desde=YYYY-MM-DD&fecha_hasta=YYYY-MM-DD&camarera_id=N&ama_nombre=X
// Retorna desglose por habitacion: asignacion, limpieza e inspeccion
app.get("/api/reportes/rendimiento/detalle-dias", requireAuthIfEnabled, async (req,res)=>{
  try{
    const fecha_desde = String(req.query?.fecha_desde || "").trim();
    const fecha_hasta = String(req.query?.fecha_hasta || "").trim();
    const camarera_id = req.query?.camarera_id ? Number(req.query.camarera_id) : null;
    const ama_nombre = String(req.query?.ama_nombre || "").trim() || null;

    if (!fecha_desde || !fecha_hasta) {
      return res.status(400).json({ ok:false, error:"Faltan fecha_desde y fecha_hasta" });
    }

    const sql = `
      SELECT
        i.fecha,
        i.habitacion_etiqueta,
        i.modulo_id,
        i.inspector_nombre AS ama_nombre,
        c.id AS camarera_id,
        c.nombre AS camarera_nombre,
        i.hora_listo_limpieza,
        i.inicio_limpieza,
        i.fin_limpieza,
        i.hora_checklist,
        TIMESTAMPDIFF(MINUTE, i.hora_listo_limpieza, i.inicio_limpieza) AS tiempo_asignacion_min,
        TIMESTAMPDIFF(MINUTE, i.inicio_limpieza, i.fin_limpieza) AS tiempo_limpieza_min,
        TIMESTAMPDIFF(MINUTE, i.fin_limpieza, i.hora_checklist) AS tiempo_inspeccion_min
      FROM inspecciones i
      JOIN inspecciones_camareras ic ON ic.inspeccion_id = i.id
      JOIN camareras c ON c.id = ic.camarera_id
      WHERE DATE(i.fecha) >= ? AND DATE(i.fecha) <= ?
        AND (? IS NULL OR ic.camarera_id = ?)
        AND (? IS NULL OR i.inspector_nombre = ?)
      ORDER BY i.fecha, i.inspector_nombre, c.nombre, i.habitacion_etiqueta
    `;

    const queryParams = [fecha_desde, fecha_hasta, camarera_id, camarera_id, ama_nombre, ama_nombre];
    const [rows] = await pool.query(sql, queryParams);

    res.json({ ok:true, data: rows });
  }catch(e){
    console.error("Error en detalle-dias:", e);
    res.status(500).json({ ok:false, error: "Error interno del servidor" });
  }
});

// GET /api/reportes/historial?modulo_id=X&etiqueta=Y&fecha=YYYY-MM-DD
app.get("/api/reportes/historial", requireAuthIfEnabled, async (req,res)=>{
  try{
    const modulo_id = String(req.query?.modulo_id || "").trim();
    const etiqueta = String(req.query?.etiqueta || "").trim();
    const fecha = String(req.query?.fecha || "").trim();

    if (!modulo_id || !etiqueta || !fecha) {
      return res.status(400).json({ ok:false, error:"Faltan modulo_id, etiqueta, fecha" });
    }

    // 1) Obtener eventos del log para esa habitacion en esa fecha
    const [logs] = await pool.query(`
      SELECT
        id, created_at AS timestamp, evento,
        estado_prev, estado_new,
        actor_name, actor_dept, source
      FROM estados_habitacion_log
      WHERE modulo_id = ? AND etiqueta = ?
        AND DATE(created_at) = ?
      ORDER BY created_at ASC
    `, [modulo_id, etiqueta, fecha]);

    // 2) Obtener inspecciones de esa habitacion en esa fecha
    const [inspecciones] = await pool.query(`
      SELECT
        i.id, i.fecha,
        i.inicio_limpieza, i.fin_limpieza, i.hora_checklist,
        c.nombre AS camarera_nombre,
        (SELECT GROUP_CONCAT(cam.nombre ORDER BY cam.id) FROM inspecciones_camareras ic2 JOIN camareras cam ON cam.id = ic2.camarera_id WHERE ic2.inspeccion_id = i.id) AS camareras_nombres,
        t.nombre AS tipo_nombre,
        i.inspector_nombre, i.inspector_dept, i.es_decorada, i.es_familiar,
        i.observaciones
      FROM inspecciones i
      LEFT JOIN camareras c ON c.id = i.camarera_id
      LEFT JOIN tipos_limpieza t ON t.id = i.tipo_limpieza_id
      WHERE i.modulo_id = ? AND i.habitacion_etiqueta = ?
        AND i.fecha = ?
      ORDER BY i.inicio_limpieza ASC
    `, [modulo_id, etiqueta, fecha]);

    // 3) Construir linea de tiempo combinada
    const timeline = [];

    // Helper para formatear hora con segundos localmente
    const formatTimeStr = (dateVal) => {
      if (!dateVal) return "--:--:--";
      const d = new Date(dateVal);
      if (isNaN(d.getTime())) return "--:--:--";
      const hh = String(d.getHours()).padStart(2, "0");
      const mm = String(d.getMinutes()).padStart(2, "0");
      const ss = String(d.getSeconds()).padStart(2, "0");
      return `${hh}:${mm}:${ss}`;
    };

    logs.forEach(l => {
      timeline.push({
        hora: formatTimeStr(l.timestamp),
        timestamp: l.timestamp,
        tipo: "log",
        evento: l.evento,
        descripcion: l.evento === "room_update"
          ? `Cambio de estado: ${l.estado_prev || "?"} → ${l.estado_new || "?"}`
          : (String(l.evento).startsWith("estado_") ? "" : l.evento),
        actor: l.actor_name || "Sistema",
        dept: l.actor_dept || "",
        color: colorDeEstado(l.estado_new)
      });
    });

    // Inspecciones como eventos en la timeline
    inspecciones.forEach(insp => {
      if (insp.inicio_limpieza) {
        timeline.push({
          hora: formatTimeStr(insp.inicio_limpieza),
          timestamp: insp.inicio_limpieza,
          tipo: "inicio_limpieza",
          evento: "INICIO LIMPIEZA",
          descripcion: `Camarera: ${insp.camareras_nombres || insp.camarera_nombre || "-"} | Tipo: ${insp.tipo_nombre || "-"}`,
          actor: insp.inspector_nombre || "-",
          dept: insp.inspector_dept || "Ama de llaves",
          color: "#C8A57A"
        });
      }
      if (insp.fin_limpieza) {
        const finDesc = `Camarera: ${insp.camareras_nombres || insp.camarera_nombre || "-"}` + (insp.observaciones ? ` | Obs: ${insp.observaciones}` : "");
        timeline.push({
          hora: formatTimeStr(insp.fin_limpieza),
          timestamp: insp.fin_limpieza,
          tipo: "fin_limpieza",
          evento: "FIN LIMPIEZA",
          descripcion: finDesc,
          actor: insp.inspector_nombre || "-",
          dept: insp.inspector_dept || "Ama de llaves",
          color: "#38BDF8"
        });
      }
      if (insp.hora_checklist) {
        const familiar = Number(insp.es_familiar) ? " (Familiar)" : "";
        const isDec = Number(insp.es_decorada) === 1;
        const camsStr = insp.camareras_nombres || insp.camarera_nombre || "-";
        timeline.push({
          hora: formatTimeStr(insp.hora_checklist),
          timestamp: insp.hora_checklist,
          tipo: "checklist",
          evento: isDec ? "HABITACION DECORADA" : "INSPECCION COMPLETADA",
          descripcion: isDec
            ? `Camarera: ${camsStr} | Inspector: ${insp.inspector_nombre || "-"}${familiar}`
            : `Inspector: ${insp.inspector_nombre || "-"}${familiar}`,
          actor: insp.inspector_nombre || "-",
          dept: insp.inspector_dept || "Ama de llaves",
          color: isDec ? "#A78BFA" : "#2EE59D"
        });
      }
    });

    // Ordenar por timestamp y por peso del tipo de evento para cronología perfecta
    const getWeight = (item) => {
      if (item.evento === "estado_lista") return 1;
      if (item.evento === "estado_limpieza") return 5;
      if (item.tipo === "inicio_limpieza") return 10;
      if (item.tipo === "fin_limpieza") return 20;
      if (item.evento === "estado_inspeccion") return 25;
      if (item.tipo === "checklist") return 30;
      if (item.evento === "estado_libre" || item.evento === "estado_ocupada limpia") return 35;
      return 50;
    };

    timeline.sort((a, b) => {
      // Ordenar por milisegundos exactos. Si los timestamps son idénticos, se recurre a la prioridad lógica (getWeight).
      const timeA = new Date(a.timestamp).getTime() || 0;
      const timeB = new Date(b.timestamp).getTime() || 0;
      if (timeA !== timeB) {
        return timeA - timeB;
      }
      return getWeight(a) - getWeight(b);
    });

    // Info de la habitacion
    const [roomInfo] = await pool.query(`
      SELECT h.etiqueta, h.modulo_id, m.descripcion AS modulo_nombre
      FROM habitaciones h
      LEFT JOIN modulos m ON m.id = h.modulo_id
      WHERE h.modulo_id = ? AND h.etiqueta = ?
      LIMIT 1
    `, [modulo_id, etiqueta]);

    res.json({
      ok: true,
      data: {
        habitacion: roomInfo[0] || { etiqueta, modulo_id },
        fecha,
        timeline
      }
    });
  }catch(e){
    console.error("Error en historial:", e);
    res.status(500).json({ ok:false, error: "Error interno del servidor" });
  }
});

function colorDeEstado(estado) {
  const map = {
    "ocupado": "#EF4444",
    "ocupada limpia": "#EF4444",
    "lista": "#FBBF24",
    "limpieza": "#C8A57A",
    "inspeccion": "#38BDF8",
    "libre": "#22C55E",
    "mantenimiento": "#7C3AED",
    "repaso": "#826142"
  };
  return map[estado] || "#9AA6C6";
}

app.get("/api/inspecciones", async (req,res)=>{
  try{
    const { modulo_id, fecha_desde, fecha_hasta, limit } = req.query;
    let sql = `
      SELECT i.*, c.nombre AS camarera_nombre, t.nombre AS tipo_nombre,
        (SELECT GROUP_CONCAT(cam.nombre ORDER BY cam.id) FROM inspecciones_camareras ic2 JOIN camareras cam ON cam.id = ic2.camarera_id WHERE ic2.inspeccion_id = i.id) AS camareras_nombres
      FROM inspecciones i
      LEFT JOIN camareras c ON c.id = i.camarera_id
      LEFT JOIN tipos_limpieza t ON t.id = i.tipo_limpieza_id
      WHERE 1=1
    `;
    const params = [];
    if(modulo_id){ sql += " AND i.modulo_id=?"; params.push(modulo_id); }
    if(fecha_desde){ sql += " AND i.fecha>=?"; params.push(fecha_desde); }
    if(fecha_hasta){ sql += " AND i.fecha<=?"; params.push(fecha_hasta); }
    sql += " ORDER BY i.created_at DESC";
    if(limit){ sql += " LIMIT ?"; params.push(Number(limit)); }

    const [rows] = await pool.query(sql, params);
    res.json({ ok:true, data: rows });
  }catch(e){
    res.status(500).json({ ok:false, error: "Error interno del servidor" });
  }
});

// POST /api/inspecciones/buscar - Busqueda avanzada con filtros
app.post("/api/inspecciones/buscar", requireAuthIfEnabled, async (req,res)=>{
  try{
    const {
      fecha_desde,
      fecha_hasta,
      camarera_id,
      modulo_id,
      habitacion_etiqueta
    } = req.body || {};

    let sql = `
      SELECT i.id, i.modulo_id, i.habitacion_etiqueta, i.fecha,
             i.camarera_id, i.tipo_limpieza_id, i.inspector_nombre,
             i.inicio_limpieza, i.fin_limpieza, i.hora_checklist,
             i.observaciones, i.es_decorada, i.es_familiar,
             i.created_at,
             c.nombre AS camarera_nombre, t.nombre AS tipo_nombre,
             (SELECT GROUP_CONCAT(cam.nombre ORDER BY cam.id) FROM inspecciones_camareras ic2 JOIN camareras cam ON cam.id = ic2.camarera_id WHERE ic2.inspeccion_id = i.id) AS camareras_nombres
      FROM inspecciones i
      LEFT JOIN camareras c ON c.id = i.camarera_id
      LEFT JOIN tipos_limpieza t ON t.id = i.tipo_limpieza_id
      WHERE 1=1
    `;
    const params = [];

    if (fecha_desde && fecha_hasta && fecha_desde === fecha_hasta) {
      sql += " AND DATE(i.fecha) = ?";
      params.push(String(fecha_desde).trim());
    } else {
      if (fecha_desde) { sql += " AND DATE(i.fecha) >= ?"; params.push(String(fecha_desde).trim()); }
      if (fecha_hasta) { sql += " AND DATE(i.fecha) <= ?"; params.push(String(fecha_hasta).trim()); }
    }
    if (camarera_id) { sql += " AND i.camarera_id = ?"; params.push(Number(camarera_id)); }
    if (modulo_id) { sql += " AND i.modulo_id = ?"; params.push(String(modulo_id).trim()); }
    if (habitacion_etiqueta) { sql += " AND i.habitacion_etiqueta = ?"; params.push(String(habitacion_etiqueta).trim()); }

    sql += " ORDER BY i.fecha DESC, i.created_at DESC LIMIT 500";

    const [rows] = await pool.query(sql, params);
    res.json({ ok: true, data: rows });
  }catch(e){
    console.error("Error en buscar inspecciones:", e);
    res.status(500).json({ ok:false, error: "Error interno del servidor" });
  }
});

// POST /api/inspecciones/actualizar - Actualizar cabecera de inspeccion
app.post("/api/inspecciones/actualizar", requireAuthIfEnabled, async (req,res)=>{
  const conn = await pool.getConnection();
  try{
    const id = Number(req.body?.id);
    if (!id) {
      conn.release();
      return res.status(400).json({ ok:false, error:"ID requerido" });
    }

    // Verificar que existe y obtener datos actuales antes del cambio
    const [exist] = await conn.query("SELECT modulo_id, habitacion_etiqueta, fecha, tipo_limpieza_id, inspector_nombre FROM inspecciones WHERE id=?", [id]);
    if (!exist.length) {
      conn.release();
      return res.status(404).json({ ok:false, error:"Inspeccion no encontrada" });
    }
    const currentIns = exist[0];

    const updates = [];
    const params = [];

    if (req.body?.fecha !== undefined) {
      updates.push("fecha=?");
      params.push(String(req.body.fecha).trim());
    }
    let camareraIds = [];
    let hasCamareraIds = false;
    if (req.body?.camarera_ids !== undefined) {
      hasCamareraIds = true;
      if (Array.isArray(req.body.camarera_ids)) {
        camareraIds = req.body.camarera_ids.map(Number).filter(id => id);
      }
      updates.push("camarera_id=?");
      params.push(camareraIds[0] || null);
    } else if (req.body?.camarera_id !== undefined) {
      updates.push("camarera_id=?");
      params.push(req.body.camarera_id ? Number(req.body.camarera_id) : null);
    }
    if (req.body?.tipo_limpieza_id !== undefined) {
      updates.push("tipo_limpieza_id=?");
      params.push(req.body.tipo_limpieza_id ? Number(req.body.tipo_limpieza_id) : null);
    }
    if (req.body?.observaciones !== undefined) {
      updates.push("observaciones=?");
      params.push(String(req.body.observaciones || '').trim());
    }
    if (req.body?.es_familiar !== undefined) {
      updates.push("es_familiar=?");
      params.push(req.body.es_familiar ? 1 : 0);
    }
    if (req.body?.es_decorada !== undefined) {
      updates.push("es_decorada=?");
      params.push(req.body.es_decorada ? 1 : 0);
    }
    if (req.body?.hora_checklist !== undefined && req.body.hora_checklist) {
      updates.push("hora_checklist=?");
      params.push(toMySQLDatetime(req.body.hora_checklist));
    }
    if (req.body?.rectificado !== undefined) {
      updates.push("rectificado=?");
      params.push(req.body.rectificado ? 1 : 0);
    }
    if (req.body?.motivo_rectificacion !== undefined) {
      updates.push("motivo_rectificacion=?");
      params.push(String(req.body.motivo_rectificacion || '').trim());
    }
    if (req.body?.inspector_nombre !== undefined) {
      updates.push("inspector_nombre=?");
      params.push(String(req.body.inspector_nombre || '').trim());
    }
    if (req.body?.modulo_id !== undefined) {
      // Al cambiar modulo_id, actualizar tambien modulo_nombre
      const nuevoModuloId = String(req.body.modulo_id).trim();
      updates.push("modulo_id=?", "modulo_nombre=?");
      params.push(nuevoModuloId);
      const [modRow] = await conn.query("SELECT descripcion FROM modulos WHERE id=?", [nuevoModuloId]);
      params.push(modRow.length ? modRow[0].descripcion : nuevoModuloId);
    }
    if (req.body?.habitacion_etiqueta !== undefined) {
      updates.push("habitacion_etiqueta=?");
      params.push(String(req.body.habitacion_etiqueta).trim());
    }

    if (!updates.length) {
      conn.release();
      return res.status(400).json({ ok:false, error:"No hay campos para actualizar" });
    }

    await conn.beginTransaction();

    params.push(id);
    await conn.query(`UPDATE inspecciones SET ${updates.join(", ")} WHERE id=?`, params);

    // Sincronizar inspecciones_camareras si se actualizo camarera_id o camarera_ids
    if (hasCamareraIds) {
      await conn.query("DELETE FROM inspecciones_camareras WHERE inspeccion_id=?", [id]);
      if (camareraIds.length) {
        const camPlaceholders = camareraIds.map(() => '(?,?)').join(',');
        await conn.query(`INSERT INTO inspecciones_camareras (inspeccion_id, camarera_id) VALUES ${camPlaceholders}`, camareraIds.flatMap(cid => [id, cid]));
      }
    } else if (req.body?.camarera_id !== undefined) {
      const newCamareraId = req.body.camarera_id ? Number(req.body.camarera_id) : null;
      await conn.query("DELETE FROM inspecciones_camareras WHERE inspeccion_id=?", [id]);
      if (newCamareraId) {
        await conn.query("INSERT INTO inspecciones_camareras (inspeccion_id, camarera_id) VALUES (?,?)", [id, newCamareraId]);
      }
    }

    // --- LOGICA DE ACTUALIZACIÓN DEL ESTADO DE LA HABITACIÓN ---
    // Determinamos si es la última inspección registrada para esta habitación (por fecha y fecha de creación)
    const targetModuloId = req.body.modulo_id !== undefined ? String(req.body.modulo_id).trim() : currentIns.modulo_id;
    const targetHabEtiqueta = req.body.habitacion_etiqueta !== undefined ? String(req.body.habitacion_etiqueta).trim() : currentIns.habitacion_etiqueta;

    // 1. REGLA DE FECHA: Solo se sincroniza el estado en vivo si la inspección editada es del día de HOY
    const todayStr = toMySQLDatetime(new Date()).slice(0, 10);
    const inspFechaStr = String(req.body.fecha || currentIns.fecha || '').slice(0, 10);
    const isToday = (inspFechaStr === todayStr);

    const [latestRows] = await conn.query(
      "SELECT id FROM inspecciones WHERE modulo_id = ? AND habitacion_etiqueta = ? ORDER BY fecha DESC, created_at DESC LIMIT 1",
      [targetModuloId, targetHabEtiqueta]
    );

    const isLatest = latestRows.length && latestRows[0].id === id;

    let roomId = null;
    try {
      roomId = await getRoomId(targetModuloId, targetHabEtiqueta, conn);
    } catch(e) {
      console.warn("No se pudo obtener roomId:", e.message);
    }

    // 2. REGLA DE CAMBIO REAL: Solo evaluar cambio de estado si el tipo de limpieza REALMENTE cambió y es de HOY
    const targetTipoId = req.body.tipo_limpieza_id !== undefined ? req.body.tipo_limpieza_id : currentIns.tipo_limpieza_id;
    const tipoCambio = (req.body.tipo_limpieza_id !== undefined && Number(req.body.tipo_limpieza_id) !== Number(currentIns.tipo_limpieza_id));

    if (isToday && isLatest && roomId && tipoCambio) {
      // Determinamos el nuevo estado de la habitación en base al tipo de limpieza
      let newRoomEstado = "libre";
      let tipoLimpiezaNombre = null;

      if (targetTipoId) {
        const [tRows] = await conn.query("SELECT nombre FROM tipos_limpieza WHERE id = ?", [targetTipoId]);
        if (tRows.length) {
          tipoLimpiezaNombre = tRows[0].nombre;
          const nameLower = String(tipoLimpiezaNombre).toLowerCase();
          if (nameLower.includes("estadia") || nameLower.includes("quiere")) {
            newRoomEstado = "ocupada limpia";
          }
        }
      }

      // Verificamos el estado actual de la habitación en base de datos
      const [roomRow] = await conn.query("SELECT estado FROM estados_habitacion WHERE habitacion_id = ?", [roomId]);
      const currentRoomEstado = String(roomRow[0]?.estado || "").toLowerCase();

      // 3. REGLA DE PROTECCIÓN: Si la habitación ya está ocupada por huéspedes, o en lista/limpieza/mantenimiento,
      // NUNCA revertir a 'libre' por la edición de una inspección.
      const noRevertirALibre = ["ocupado", "lista", "limpieza", "mantenimiento"].includes(currentRoomEstado) && newRoomEstado === "libre";

      if (roomRow.length && roomRow[0].estado !== newRoomEstado && !noRevertirALibre) {
        const prevEstado = roomRow[0].estado;

        if (newRoomEstado === "ocupada limpia") {
          // Intentar restaurar el headcount desde el log de última ocupación
          let adultos = 2;
          let ninos = 0;
          const [logRows] = await conn.query(
            "SELECT patch_json FROM estados_habitacion_log WHERE habitacion_id = ? AND evento = 'estado_ocupado' ORDER BY id DESC LIMIT 1",
            [roomId]
          );
          if (logRows.length) {
            try {
              const patchObj = JSON.parse(logRows[0].patch_json || "{}");
              if (patchObj.adultos !== undefined && patchObj.adultos !== null) adultos = Number(patchObj.adultos);
              if (patchObj.ninos !== undefined && patchObj.ninos !== null) ninos = Number(patchObj.ninos);
            } catch (jsonErr) {}
          }

          await conn.query(
            "UPDATE estados_habitacion SET estado = ?, adultos = ?, ninos = ?, tipo_limpieza = ? WHERE habitacion_id = ?",
            [newRoomEstado, adultos, ninos, tipoLimpiezaNombre, roomId]
          );
        } else {
          // Cambiar a libre y resetear headcount a 0
          await conn.query(
            "UPDATE estados_habitacion SET estado = ?, adultos = 0, ninos = 0, tipo_limpieza = NULL WHERE habitacion_id = ?",
            [newRoomEstado, roomId]
          );
        }

        // Insertar log en estados_habitacion_log con el actor real en sesión
        const actorName = req.user?.name || req.body?.actor_name || req.headers['x-actor-name'] || req.body?.modificado_por || 'Usuario';
        const actorDept = req.user?.dept || req.body?.actor_dept || req.headers['x-actor-dept'] || req.body?.modificado_dept || 'Reportes';
        await conn.query(`
          INSERT INTO estados_habitacion_log 
            (habitacion_id, modulo_id, etiqueta, actor_name, actor_dept, source, evento, estado_prev, estado_new, patch_json)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `, [
          roomId,
          targetModuloId,
          targetHabEtiqueta,
          actorName,
          actorDept,
          'inspeccion',
          `estado_${newRoomEstado}`,
          prevEstado,
          newRoomEstado,
          JSON.stringify({ estado: newRoomEstado, source: "inspeccion_actualizar" })
        ]);

        // Guardar para emitir socket al hacer commit
        conn._emitRoomUpdateId = roomId;
      }
    }

    await conn.commit();
    conn.release();

    // Emitir socket si hubo cambio de estado de la habitacion
    if (conn._emitRoomUpdateId) {
      try {
        const updated = await fetchOneRoom(conn._emitRoomUpdateId);
        if (updated && io) {
          io.emit("room_update", updated);
        }
      } catch (e) {
        console.warn("No se pudo emitir por sockets:", e.message);
      }
    }

    res.json({ ok: true });
  }catch(e){
    await conn.rollback();
    conn.release();
    console.error("Error actualizando inspeccion:", e);
    res.status(500).json({ ok:false, error: "Error interno del servidor" });
  }
});

// POST /api/inspecciones/detalle/actualizar - Actualizar estado de un item del checklist
app.post("/api/inspecciones/detalle/actualizar", requireAuthIfEnabled, async (req,res)=>{
  try{
    const id = Number(req.body?.id);
    const estado = String(req.body?.estado || '').trim().toUpperCase();

    if (!id) return res.status(400).json({ ok:false, error:"ID de detalle requerido" });
    if (!['CUMPLE','NO_CUMPLE','NO_APLICA'].includes(estado)) {
      return res.status(400).json({ ok:false, error:"Estado invalido. Use CUMPLE, NO_CUMPLE o NO_APLICA" });
    }

    await pool.query("UPDATE inspeccion_detalles SET estado=? WHERE id=?", [estado, id]);
    res.json({ ok: true });
  }catch(e){
    console.error("Error actualizando detalle:", e);
    res.status(500).json({ ok:false, error: "Error interno del servidor" });
  }
});

// POST /api/inspecciones/eliminar - Eliminar una inspeccion
app.post("/api/inspecciones/eliminar", requireAuthIfEnabled, async (req,res)=>{
  try{
    const id = Number(req.body?.id);
    if (!id) return res.status(400).json({ ok:false, error:"ID requerido" });

    const [exist] = await pool.query("SELECT id FROM inspecciones WHERE id=?", [id]);
    if (!exist.length) return res.status(404).json({ ok:false, error:"Inspeccion no encontrada" });

    await pool.query("DELETE FROM inspeccion_detalles WHERE inspeccion_id=?", [id]);
    await pool.query("DELETE FROM inspecciones_camareras WHERE inspeccion_id=?", [id]);
    await pool.query("DELETE FROM inspecciones WHERE id=?", [id]);

    res.json({ ok: true });
  }catch(e){
    console.error("Error eliminando inspeccion:", e);
    res.status(500).json({ ok:false, error: "Error interno del servidor" });
  }
});

app.get("/api/inspecciones/:id", async (req,res)=>{
  try{
    const id = Number(req.params.id);
    if(!id) return res.status(400).json({ ok:false, error:"ID requerido" });

    const [ins] = await pool.query(`
      SELECT i.*, c.nombre AS camarera_nombre, t.nombre AS tipo_nombre
      FROM inspecciones i
      LEFT JOIN camareras c ON c.id = i.camarera_id
      LEFT JOIN tipos_limpieza t ON t.id = i.tipo_limpieza_id
      WHERE i.id=?
    `, [id]);
    if(!ins.length) return res.status(404).json({ ok:false, error:"No encontrada" });

    const [detalles] = await pool.query(`
      Select d.id, d.item_id, d.estado, ci.nombre AS item_nombre, cc.nombre AS categoria_nombre
      FROM inspeccion_detalles d
      JOIN checklist_items ci ON ci.id = d.item_id
      JOIN checklist_categorias cc ON cc.id = ci.categoria_id
      WHERE d.inspeccion_id=?
      ORDER BY ci.orden
    `, [id]);

    const [cams] = await pool.query("SELECT camarera_id FROM inspecciones_camareras WHERE inspeccion_id=?", [id]);
    const camarera_ids = cams.map(row => row.camarera_id);

    res.json({ ok:true, data: { ...ins[0], detalles, camarera_ids } });
  }catch(e){
    res.status(500).json({ ok:false, error: "Error interno del servidor" });
  }
});

// GET /api/inspections/active - Listar inspecciones activas en tiempo real
app.get("/api/inspections/active", requireAuthIfEnabled, (req, res) => {
  const result = [];
  for (const [key, item] of activeInspections.entries()) {
    result.push({
      modulo_id: item.modulo_id,
      etiqueta: item.etiqueta,
      usuario: item.usuario,
      dept: item.dept,
      startedAt: item.startedAt
    });
  }
  res.json({ ok: true, data: result });
});

// POST /api/inspections/leave - Liberar lock de inspección activa (beacon / exit)
app.post("/api/inspections/leave", requireAuthIfEnabled, (req, res) => {
  const modulo_id = String(req.body?.modulo_id || "").trim();
  const etiqueta  = String(req.body?.etiqueta || "").trim();
  const usuario   = String(req.body?.usuario || "").trim();
  if (modulo_id && etiqueta) {
    const k = `${modulo_id}::${etiqueta.toUpperCase()}`;
    const existing = activeInspections.get(k);
    if (existing && (!usuario || existing.usuario.toLowerCase().trim() === usuario.toLowerCase().trim())) {
      if (existing.socketId && socketInspections.has(existing.socketId)) {
        socketInspections.get(existing.socketId).delete(k);
      }
      activeInspections.delete(k);
      io.emit("inspection:active_change", {
        modulo_id,
        etiqueta,
        active: false
      });
      console.log(`🔓 [LOCK LIBERADO POR BEACON/POST] ${k}`);
    }
  }
  res.json({ ok: true });
});

// ===== ROOMS =====

// POST /api/habitaciones/precio-especial - Actualizar precio especial de una habitacion
app.post("/api/habitaciones/precio-especial", requireAuthIfEnabled, async (req,res)=>{
  try{
    const id = Number(req.body?.id);
    const precio_especial = req.body?.precio_especial;

    if (!id) return res.status(400).json({ ok:false, error:"ID de habitacion requerido" });

    // Si precio_especial es null o undefined, lo ponemos NULL (quitar precio especial)
    if (precio_especial === null || precio_especial === undefined || precio_especial === '') {
      await pool.query("UPDATE habitaciones SET precio_especial=NULL WHERE id=?", [id]);
    } else {
      const precio = Number(precio_especial);
      if (!Number.isFinite(precio) || precio < 0) {
        return res.status(400).json({ ok:false, error:"Precio invalido" });
      }
      await pool.query("UPDATE habitaciones SET precio_especial=? WHERE id=?", [precio, id]);
    }

    res.json({ ok:true });
  }catch(e){
    console.error("Error actualizando precio especial:", e);
    res.status(500).json({ ok:false, error: "Error interno del servidor" });
  }
});

// GET /api/precios-especiales-habitacion?modulo_id=X&es_familiar=0
app.get("/api/precios-especiales-habitacion", requireAuthIfEnabled, async (req,res)=>{
  try{
    const modulo_id = String(req.query?.modulo_id || "").trim();
    if(!modulo_id) return res.status(400).json({ ok:false, error:"Falta modulo_id" });
    const es_familiar = req.query?.es_familiar !== undefined ? (Number(req.query.es_familiar) ? 1 : 0) : null;

    let sql = `
      SELECT pe.id, pe.habitacion_id, pe.tipo_limpieza_id, pe.precio, pe.es_familiar,
             h.etiqueta AS habitacion_etiqueta, t.nombre AS tipo_nombre
      FROM precios_especiales_habitacion pe
      JOIN habitaciones h ON h.id = pe.habitacion_id
      JOIN tipos_limpieza t ON t.id = pe.tipo_limpieza_id
      WHERE h.modulo_id = ?
    `;
    const params = [modulo_id];
    if (es_familiar !== null) {
      sql += " AND pe.es_familiar = ?";
      params.push(es_familiar);
    }
    sql += " ORDER BY h.etiqueta, t.id, pe.es_familiar";

    const [rows] = await pool.query(sql, params);

    res.json({ ok:true, data: rows });
  }catch(e){
    res.status(500).json({ ok:false, error: "Error interno del servidor" });
  }
});

// POST /api/precios-especiales-habitacion/update
app.post("/api/precios-especiales-habitacion/update", requireAuthIfEnabled, async (req,res)=>{
  try{
    const habitacion_id = Number(req.body?.habitacion_id);
    const tipo_limpieza_id = Number(req.body?.tipo_limpieza_id);
    const es_familiar = req.body?.es_familiar ? 1 : 0;
    const precio = req.body?.precio;

    if (!habitacion_id || !tipo_limpieza_id) {
      return res.status(400).json({ ok:false, error:"Faltan datos" });
    }

    if (precio === null || precio === undefined || precio === '' || Number(precio) <= 0) {
      await pool.query(
        "DELETE FROM precios_especiales_habitacion WHERE habitacion_id=? AND tipo_limpieza_id=? AND es_familiar=?",
        [habitacion_id, tipo_limpieza_id, es_familiar]
      );
    } else {
      const val = Number(precio);
      if (!Number.isFinite(val) || val < 0) {
        return res.status(400).json({ ok:false, error:"Precio invalido" });
      }
      await pool.query(`
        INSERT INTO precios_especiales_habitacion (habitacion_id, tipo_limpieza_id, es_familiar, precio)
        VALUES (?,?,?,?)
        ON DUPLICATE KEY UPDATE precio=?
      `, [habitacion_id, tipo_limpieza_id, es_familiar, val, val]);
    }

    res.json({ ok:true });
  }catch(e){
    console.error("Error actualizando precio especial:", e);
    res.status(500).json({ ok:false, error: "Error interno del servidor" });
  }
});

app.get("/api/rooms", requireAuthIfEnabled, async (req,res)=>{
  try{
    const modulo_id = String(req.query?.modulo_id || "").trim();
    if(!modulo_id) return res.status(400).json({ ok:false, error:"Falta modulo_id" });

    const [rows] = await pool.query(`
      SELECT
        h.id AS habitacion_id,
        h.etiqueta,
        h.precio_especial,
        h.es_familiar,
        h.modulo_id,
        COALESCE(e.estado,'libre') AS estado,
        COALESCE(e.adultos,0) AS adultos,
        COALESCE(e.ninos,0) AS ninos,
        COALESCE(e.observaciones,'') AS observaciones,
        e.desde,
        e.inicio_limpieza,
        e.fin_limpieza,
        e.inicio_repaso,
        e.repaso,
        e.camarera_asignada,
        e.tipo_limpieza,
        e.decorada,
        e.inspector_asignado,
        e.prioridad_limpieza,
        e.actualizado,
        e.hora_listo_limpieza
      FROM habitaciones h
      LEFT JOIN estados_habitacion e ON e.habitacion_id = h.id
      WHERE h.modulo_id = ?
      ORDER BY h.etiqueta
    `,[modulo_id]);

    res.json({ ok:true, data: rows });
  }catch(e){
    res.status(500).json({ ok:false, error: "Error interno del servidor" });
  }
});

// ===== UPDATE =====
async function getRoomId(modulo_id, etiqueta, conn){
  const executor = conn || pool;
  const [rows] = await executor.query(
    "SELECT id FROM habitaciones WHERE modulo_id=? AND etiqueta=? LIMIT 1",
    [modulo_id, etiqueta]
  );
  return rows[0]?.id || null;
}

async function fetchOneRoom(habitacion_id, conn){
  const executor = conn || pool;
  const [rows] = await executor.query(`
    SELECT
      h.id AS habitacion_id,
      h.etiqueta,
      h.modulo_id,
      COALESCE(e.estado,'libre') AS estado,
      COALESCE(e.adultos,0) AS adultos,
      COALESCE(e.ninos,0) AS ninos,
      COALESCE(e.observaciones,'') AS observaciones,
      e.desde,
      e.inicio_limpieza,
      e.fin_limpieza,
      e.inicio_repaso,
      e.repaso,
      e.camarera_asignada,
      e.tipo_limpieza,
      e.decorada,
      e.inspector_asignado,
      e.prioridad_limpieza,
      e.actualizado,
      e.hora_listo_limpieza
    FROM habitaciones h
    LEFT JOIN estados_habitacion e ON e.habitacion_id = h.id
    WHERE h.id = ?
    LIMIT 1
  `,[habitacion_id]);

  return rows[0] || null;
}

async function logRoomEvent({ before, after, patch, actor, source }, conn) {
  const executor = conn || pool;
  try {
    if (!before && !after) return;
    
    // Evitar registrar entradas si el estado de la habitación no cambió (evita duplicados/ruido)
    if (before && after && before.estado === after.estado) {
      return;
    }

    const ref = after || before || {};
    const patchJson = JSON.stringify(patch || {});
    const actorId = actor?.id ?? null;
    const actorName = actor?.name ?? null;
    const actorDept = actor?.dept ?? null;
    const src = source ?? null;

    let evento = "room_update";
    if (patch?.estado) evento = `estado_${String(patch.estado).trim().toLowerCase()}`;

    await executor.query(`
      INSERT INTO estados_habitacion_log
        (habitacion_id, modulo_id, etiqueta, actor_id, actor_name, actor_dept, source, evento, estado_prev, estado_new, patch_json)
      VALUES
        (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, [
      ref.habitacion_id || null,
      ref.modulo_id || null,
      ref.etiqueta || null,
      actorId,
      actorName,
      actorDept,
      src,
      evento,
      before?.estado || null,
      after?.estado || null,
      patchJson
    ]);
  } catch (e) {
    console.warn("No se pudo registrar historial:", e.message);
  }
}

function normalizePatch(patch){
  const p = patch || {};
  const out = {};

  if ("_skipEstadoUpdate" in p) out._skipEstadoUpdate = p._skipEstadoUpdate;

  const hasEstado = ("estado" in p);
  if (hasEstado) out.estado = p.estado ?? null;
  else out.estado = "libre";

  if ("adultos" in p) out.adultos = Number.isFinite(Number(p.adultos)) ? Number(p.adultos) : 0;
  else if (p.estado === "libre") out.adultos = 0;
  else out.adultos = null;

  if ("ninos" in p) out.ninos = Number.isFinite(Number(p.ninos)) ? Number(p.ninos) : 0;
  else out.ninos = null;

  if ("observaciones" in p) out.observaciones = (p.observaciones == null) ? "" : String(p.observaciones);
  else if (p.estado === "libre") out.observaciones = "";
  else out.observaciones = null;

  if ("camarera_asignada" in p) out.camarera_asignada = p.camarera_asignada ?? null;
  if ("tipo_limpieza" in p) out.tipo_limpieza = p.tipo_limpieza ?? null;
  if ("decorada" in p) {
    const v = p.decorada;
    out.decorada = (v === true || v === 1 || String(v).trim().toLowerCase() === "si" || String(v).trim() === "1") ? 1 : 0;
  } else if (p.estado === "libre" || p.estado === "lista") {
    out.decorada = 0;
  }
  if ("inspector_asignado" in p) out.inspector_asignado = p.inspector_asignado ?? null;
  if ("prioridad_limpieza" in p) out.prioridad_limpieza = p.prioridad_limpieza ?? null;
  if ("desde" in p) out.desde = toMySQLDatetime(p.desde);
  if ("inicio_limpieza" in p) out.inicio_limpieza = toMySQLDatetime(p.inicio_limpieza);
  if ("fin_limpieza" in p) out.fin_limpieza = toMySQLDatetime(p.fin_limpieza);
  if ("inicio_repaso" in p) out.inicio_repaso = toMySQLDatetime(p.inicio_repaso);
  if ("repaso" in p) out.repaso = p.repaso ?? null;
  if ("hora_listo_limpieza" in p) out.hora_listo_limpieza = toMySQLDatetime(p.hora_listo_limpieza);
  // inspeccion: fin_limpieza se usa como inicio del timer de inspeccion

  out._skipEstadoUpdate = !hasEstado;
  return out;
}

// ===== RESOLUCIÓN AUTOMÁTICA DE NOMBRES DE CAMARERA =====
async function resolveCamareraNameById(id, conn) {
  const executor = conn || pool;
  try {
    const numId = Number(id);
    if (!numId || isNaN(numId)) return null;
    const [cams] = await executor.query("SELECT nombre FROM camareras WHERE id=? LIMIT 1", [numId]);
    if (cams[0]?.nombre) return cams[0].nombre;
    const [users] = await executor.query("SELECT nombre FROM usuarios WHERE id=? LIMIT 1", [numId]);
    if (users[0]?.nombre) return users[0].nombre;
  } catch (e) {
    console.warn("⚠️ Error resolviendo camarera por ID:", e.message);
  }
  return null;
}

async function resolveCamarerasString(raw, conn) {
  if (!raw) return raw;
  const str = String(raw).trim();
  if (!str) return str;

  const parts = str.split(",").map(p => p.trim()).filter(Boolean);
  const resolved = [];

  for (const part of parts) {
    const m = /^camarera\s+(\d+)$/i.exec(part);
    if (m) {
      const realName = await resolveCamareraNameById(m[1], conn);
      resolved.push(realName || part);
    } else if (/^\d+$/.test(part)) {
      const realName = await resolveCamareraNameById(part, conn);
      resolved.push(realName || part);
    } else {
      resolved.push(part);
    }
  }

  return resolved.join(", ");
}

async function resolveCamarerasInObs(obs, conn) {
  if (!obs || typeof obs !== "string") return obs;
  const regex = /\bCamarera\s+(\d+)\b/gi;
  const matches = [...obs.matchAll(regex)];
  if (!matches.length) return obs;

  let result = obs;
  for (const m of matches) {
    const fullMatch = m[0];
    const id = m[1];
    const realName = await resolveCamareraNameById(id, conn);
    if (realName) {
      result = result.replace(fullMatch, realName);
    }
  }
  return result;
}

async function upsertEstadoByRoomId(habitacion_id, patch, conn){
  const executor = conn || pool;

  // Blindaje: Si camarera_asignada u observaciones vienen con formato provisional ("Camarera 21" o número), resolver nombre real
  if (patch && patch.camarera_asignada) {
    patch.camarera_asignada = await resolveCamarerasString(patch.camarera_asignada, executor);
  }
  if (patch && patch.observaciones) {
    patch.observaciones = await resolveCamarerasInObs(patch.observaciones, executor);
  }

  const p = normalizePatch(patch);

  // Si las columnas no están presentes en el patch original, ponemos 1 (skip). Si están, ponemos 0.
  const skipCamarera = (patch && "camarera_asignada" in patch) ? 0 : 1;
  const skipTipo = (patch && "tipo_limpieza" in patch) ? 0 : 1;
  const skipInspector = (patch && "inspector_asignado" in patch) ? 0 : 1;
  const skipPrioridad = (patch && "prioridad_limpieza" in patch) ? 0 : 1;
  const skipDesde = (patch && "desde" in patch) ? 0 : 1;
  const skipInicioLimpieza = (patch && "inicio_limpieza" in patch) ? 0 : 1;
  const skipFinLimpieza = (patch && "fin_limpieza" in patch) ? 0 : 1;
  const skipInicioRepaso = (patch && "inicio_repaso" in patch) ? 0 : 1;
  const skipRepaso = (patch && "repaso" in patch) ? 0 : 1;
  const skipHoraListo = (patch && "hora_listo_limpieza" in patch) ? 0 : 1;

  await executor.query(`
    INSERT INTO estados_habitacion
      (habitacion_id, estado, adultos, ninos, observaciones, desde, inicio_limpieza, fin_limpieza, inicio_repaso, repaso, camarera_asignada, tipo_limpieza, decorada, inspector_asignado, prioridad_limpieza, hora_listo_limpieza)
    VALUES
      (?, ?, COALESCE(?,0), COALESCE(?,0), ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?,0), ?, ?, ?)
    ON DUPLICATE KEY UPDATE
      estado = CASE WHEN ? = 1 THEN estado ELSE COALESCE(VALUES(estado), estado) END,
      adultos = COALESCE(VALUES(adultos), adultos),
      ninos = COALESCE(VALUES(ninos), ninos),
      observaciones = COALESCE(VALUES(observaciones), observaciones),
      desde = CASE WHEN ? = 1 THEN desde ELSE VALUES(desde) END,
      inicio_limpieza = CASE WHEN ? = 1 THEN inicio_limpieza ELSE VALUES(inicio_limpieza) END,
      fin_limpieza = CASE WHEN ? = 1 THEN fin_limpieza ELSE VALUES(fin_limpieza) END,
      inicio_repaso = CASE WHEN ? = 1 THEN inicio_repaso ELSE VALUES(inicio_repaso) END,
      repaso = CASE WHEN ? = 1 THEN repaso ELSE VALUES(repaso) END,
      camarera_asignada = CASE WHEN ? = 1 THEN camarera_asignada ELSE VALUES(camarera_asignada) END,
      tipo_limpieza = CASE WHEN ? = 1 THEN tipo_limpieza ELSE VALUES(tipo_limpieza) END,
      decorada = CASE WHEN ? IS NULL THEN decorada ELSE VALUES(decorada) END,
      inspector_asignado = CASE WHEN ? = 1 THEN inspector_asignado ELSE VALUES(inspector_asignado) END,
      prioridad_limpieza = CASE WHEN ? = 1 THEN prioridad_limpieza ELSE VALUES(prioridad_limpieza) END,
      hora_listo_limpieza = CASE WHEN ? = 1 THEN hora_listo_limpieza ELSE VALUES(hora_listo_limpieza) END,
      actualizado = CURRENT_TIMESTAMP
  `, [
    habitacion_id,
    p.estado ?? null,
    p.adultos,
    p.ninos,
    p.observaciones,
    p.desde,
    p.inicio_limpieza,
    p.fin_limpieza,
    p.inicio_repaso,
    p.repaso,
    p.camarera_asignada,
    p.tipo_limpieza,
    p.decorada,
    p.inspector_asignado,
    p.prioridad_limpieza,
    p.hora_listo_limpieza,
    p._skipEstadoUpdate ? 1 : 0,
    skipDesde,
    skipInicioLimpieza,
    skipFinLimpieza,
    skipInicioRepaso,
    skipRepaso,
    skipCamarera,
    skipTipo,
    p.decorada,
    skipInspector,
    skipPrioridad,
    skipHoraListo
  ]);
}

app.post("/api/room/update", requireAuthIfEnabled, async (req,res)=>{
  try{
    const modulo_id = String(req.body?.modulo_id || "").trim();
    const etiqueta  = String(req.body?.etiqueta || "").trim();
    const patch     = req.body?.patch || null;
    const actor     = req.body?.actor || null;
    const source    = req.body?.source || null;

    const expectedState = req.body?.expectedState || null;

    if(!modulo_id || !etiqueta || !patch){
      return res.status(400).json({ ok:false, error:"Faltan datos (modulo_id, etiqueta, patch)" });
    }

    // ✅ Validar ocupación: debe haber al menos 1 adulto
    if (patch?.estado === "ocupado") {
      const adults = Number(patch?.adultos);
      if (!Number.isFinite(adults) || adults < 1) {
        return res.status(400).json({ ok:false, error:"Debe haber al menos 1 adulto para ocupar" });
      }
    }

    const roomId = await getRoomId(modulo_id, etiqueta);
    if(!roomId) return res.status(404).json({ ok:false, error:"Habitación no existe" });
    const cur = await fetchOneRoom(roomId);

    console.log("=== API UPDATE ROOM ===");
    console.log("-> Body recibido:", JSON.stringify(req.body));
    console.log("-> Estado actual en BD (cur):", cur?.estado);

    if (expectedState && cur && String(expectedState).trim().toLowerCase() !== String(cur.estado || "libre").trim().toLowerCase()) {
      console.log("-> [BLOQUEADO] Pantalla desactualizada detected");
      return res.status(409).json({ ok:false, error:"DESACTUALIZADO", message:"La habitación cambió de estado en la base de datos." });
    }

    if (patch && !("estado" in patch)) {
      console.log("-> [INYECTADO] Inyectando estado de BD:", cur?.estado);
      patch.estado = cur?.estado || "libre";
    }

    if (patch?.estado === "mantenimiento") {
      if (cur?.estado !== "libre") {
        return res.status(400).json({ ok:false, error:"Solo se puede poner en mantenimiento si la habitación está LIBRE." });
      }
    }

    // ✅ Validacion centralizada de transiciones de estado (cierra hueco server-side).
    // NO se aplica a "libre" porque mas abajo tiene su propia logica por rol.
    if (patch?.estado && String(patch.estado).trim().toLowerCase() !== "libre") {
      const role = normalizeRole(req.user?.dept || actor?.dept || "");
      const result = checkStateTransition(cur?.estado, patch.estado, role, source);
      if (!result.ok) {
        console.log(`-> [BLOQUEADO] ${result.error} (cur=${cur?.estado} -> new=${patch.estado}, role=${role}, source=${source || "-"})`);
        return res.status(result.code).json({ ok:false, error: result.error });
      }
    }

    if (patch?.estado === "libre") {
      const curEstado = String(cur?.estado || "").trim().toLowerCase();
      const role = normalizeRole(req.user?.dept || actor?.dept || "");
      const fromInspeccion = String(source || "").trim().toLowerCase() === "inspeccion";

      // ✅ Si ya está libre, permitir cualquier actualización sin cambiar el estado.
      if (curEstado === "libre") {
        // OK (Evita fallos por envío doble o reintentos)
      } else {
        // INSPECCION: La habitación está siendo inspeccionada. Solo un Administrador puede liberar desde afuera, o completarse desde la hoja de inspección
        if (curEstado === "inspeccion") {
          if (!fromInspeccion && role !== "ADMIN") {
            return res.status(403).json({ ok:false, error:"La habitación está en proceso de inspección. Solo un Administrador puede liberarla desde aquí." });
          }
        }

        if (curEstado === "limpieza" && role !== "ADMIN" && !(role === "AMA_LLAVES" && fromInspeccion)) {
          return res.status(403).json({ ok:false, error:"Solo Administrador puede liberar si está en LIMPIEZA." });
        }

        if (role === "AMA_LLAVES") {
          // ✅ AMA DE LLAVES puede liberar desde: mantenimiento, repaso, y tambien inspeccion/limpieza si viene del flujo de inspección
          const estadosPermitidos = ["mantenimiento", "repaso"];
          if (fromInspeccion) {
            estadosPermitidos.push("inspeccion", "limpieza");
          }
          if (!estadosPermitidos.includes(curEstado)) {
            return res.status(403).json({ ok:false, error:"Ama de llaves solo puede liberar habitaciones en MANTENIMIENTO o REPASO (o completando la hoja de inspección)." });
          }
        } else if (role === "RECEPCION") {
          const allowed = new Set(["ocupado", "ocupada limpia", "mantenimiento", "lista", "repaso"]);
          if (!allowed.has(curEstado)) {
            return res.status(403).json({ ok:false, error:"Recepción solo puede liberar si está OCUPADA, en MANTENIMIENTO, REPASO o LISTA." });
          }
        } else if (role === "ADMIN") {
          const allowed = new Set(["ocupado", "ocupada limpia", "mantenimiento", "lista", "limpieza", "inspeccion", "repaso"]);
          if (!allowed.has(curEstado)) {
            return res.status(403).json({ ok:false, error:"Administrador solo puede liberar estados permitidos." });
          }
        } else {
          return res.status(403).json({ ok:false, error:"No tienes permiso para liberar habitaciones." });
        }
      }
    }

    // ✅ Validacion server-side de decorada: solo AMA_LLAVES o ADMIN.
    // (El frontend ya bloquea via canUseDecorada, pero el server no tenia nada.)
    if ("decorada" in patch) {
      const decoradaRole = normalizeRole(req.user?.dept || actor?.dept || "");
      if (decoradaRole !== "AMA_LLAVES" && decoradaRole !== "ADMIN") {
        return res.status(403).json({
          ok: false,
          error: "Solo Ama de llaves o Administrador puede marcar como decorada."
        });
      }
    }

    // Blindaje de inicio_limpieza y fin_limpieza contra reloj/offset desfasado en teléfonos móviles
    const serverNow = toMySQLDatetime(new Date());
    if (patch?.inicio_limpieza) {
      const iniMysql = toMySQLDatetime(patch.inicio_limpieza);
      if (!iniMysql || iniMysql.slice(0, 10) !== serverNow.slice(0, 10)) {
        console.warn(`[ROOM UPDATE TIME FIX] Corrigiendo inicio_limpieza desfasada (${patch.inicio_limpieza}) -> ${serverNow}`);
        patch.inicio_limpieza = serverNow;
      }
    }
    if (patch?.fin_limpieza) {
      const finMysql = toMySQLDatetime(patch.fin_limpieza);
      const iniRef = toMySQLDatetime(patch.inicio_limpieza || cur?.inicio_limpieza);
      if (!finMysql || finMysql.slice(0, 10) !== serverNow.slice(0, 10) || (iniRef && finMysql < iniRef)) {
        console.warn(`[ROOM UPDATE TIME FIX] Corrigiendo fin_limpieza desfasada (${patch.fin_limpieza}) -> ${serverNow}`);
        patch.fin_limpieza = serverNow;
      }
    }

    const normalized = normalizePatch(patch);
    await upsertEstadoByRoomId(roomId, normalized);
    const updated = await fetchOneRoom(roomId);
    await logRoomEvent({ before: cur, after: updated, patch, actor, source });

    const oldEstado = cur?.estado || "";
    const newEstado = updated?.estado || "";

    io.emit("room_update", updated);

    if (newEstado === "libre" || newEstado === "ocupada limpia") {
      clearActiveInspection(modulo_id, etiqueta);
    }

    // Enviar push notifications segun el tipo de cambio
    const oldPrio = cur?.prioridad_limpieza || "";
    const newPrio = updated?.prioridad_limpieza || "";
    const src = String(source || "").trim().toLowerCase();

    // Verificar si cambio la prioridad
    const prioCambio = String(oldPrio || "").toLowerCase() !== String(newPrio || "").toLowerCase();
    const tienePrio = String(newPrio || "").toLowerCase() === "alta";

    // Si solo cambio prioridad (sin cambio de estado), notificar prioridad
    if (prioCambio && oldEstado === newEstado) {
      sendPushToAll(
        modulo_id + " - " + etiqueta,
        tienePrio ? "🔴 PRIORIDAD ALTA - Habitacion marcada como prioridad" : "Prioridad removida",
        "./index.html"
      ).catch(() => {});
    }
    // Si NO hubo cambio de estado, NO enviar notificación push de estado
    else if (oldEstado === newEstado) {
      // No-op: Evitar notificaciones falsas al actualizar metadata o cerrar pantalla
    }
    // OCUPADO → Notificar a todos
    else if (newEstado === "ocupado") {
      sendPushToAll(
        modulo_id + " - " + etiqueta,
        "OCUPADO - Habitacion ocupada",
        "./index.html"
      ).catch(() => {});
    }
    // LISTA (liberada para limpieza) → Notificar a todos
    else if ((oldEstado === "ocupado" || oldEstado === "ocupada limpia") && newEstado === "lista") {
      sendPushToAll(
        modulo_id + " - " + etiqueta,
        "LISTA PARA LIMPIEZA - Habitacion liberada para limpieza",
        "./index.html"
      ).catch(() => {});
    }
    // INSPECCION COMPLETADA (inspeccion → libre desde flujo inspeccion) → Notificar a todos
    else if (oldEstado === "inspeccion" && newEstado === "libre" && src === "inspeccion") {
      sendPushToAll(
        modulo_id + " - " + etiqueta,
        "INSPECCION COMPLETADA - Habitacion liberada",
        "./index.html"
      ).catch(() => {});
    }
    // Otros cambios de estado reales: notificar a todos
    else {
      sendRoomPushNotification(updated).catch(() => {});
    }

    res.json({ ok:true, data: updated });
  }catch(e){
    console.error("❌ Error en /api/room/update:", e);
    res.status(500).json({ ok:false, error: e.message || "Error interno del servidor" });
  }
});

// ===== PUSH NOTIFICATIONS =====

/** Enviar push notification solo a usuarios con ciertos roles */
async function sendPushToRoles(title, body, url, targetRoles) {
  try {
    const targets = (targetRoles || []).map(r => String(r).trim().toUpperCase());
    console.log("-> [PUSH] Enviando push por roles. Destinos permitidos:", targets);
    
    const [rows] = await pool.query(
      `SELECT id, endpoint, auth, p256dh, usuario_dept FROM push_subscriptions`
    );
    console.log(`-> [PUSH] Suscripciones totales encontradas en BD: ${rows.length}`);
    
    const filteredRows = rows.filter(sub => {
      const normalized = normalizeRole(sub.usuario_dept);
      console.log(`   - Suscripción ID ${sub.id}: departamento crudo "${sub.usuario_dept}" -> rol normalizado "${normalized}"`);
      return targets.includes(normalized);
    });
    
    console.log(`-> [PUSH] Suscripciones filtradas que recibirán la push: ${filteredRows.length}`);
    if (!filteredRows.length) return;

    const payload = JSON.stringify({ title, body, url: url || "./index.html" });

    await Promise.allSettled(filteredRows.map(async (sub) => {
      try {
        await webpush.sendNotification({ endpoint: sub.endpoint, keys: { auth: sub.auth, p256dh: sub.p256dh } }, payload);
        console.log(`-> [PUSH] Push enviada con éxito a suscripción ID ${sub.id}`);
      } catch (err) {
        console.warn(`-> [PUSH] Error enviando a suscripción ID ${sub.id}:`, err.message);
        if (err.statusCode === 410 || err.statusCode === 404) {
          console.log(`-> [PUSH] Eliminando suscripción inactiva ID ${sub.id}`);
          await pool.query("DELETE FROM push_subscriptions WHERE id=?", [sub.id]);
        }
      }
    }));
  } catch (e) {
    console.warn("Error enviando push por roles:", e.message);
  }
}

/** Enviar push notification a todos los usuarios suscritos */
async function sendPushToAll(title, body, url) {
  try {
    console.log(`-> [PUSH ALL] Iniciando envío de push. Título: "${title}", Cuerpo: "${body}"`);
    const [rows] = await pool.query("SELECT id, endpoint, auth, p256dh FROM push_subscriptions");
    console.log(`-> [PUSH ALL] Suscripciones totales encontradas en BD: ${rows.length}`);
    if (!rows.length) return;

    const payload = JSON.stringify({ title, body, url: url || "./index.html" });

    await Promise.allSettled(rows.map(async (sub) => {
      try {
        console.log(`   - Enviando push a ID ${sub.id}...`);
        await webpush.sendNotification({ endpoint: sub.endpoint, keys: { auth: sub.auth, p256dh: sub.p256dh } }, payload);
        console.log(`   - Push enviada con éxito a ID ${sub.id}`);
      } catch (err) {
        console.warn(`   - Error enviando a ID ${sub.id}:`, err.message);
        if (err.statusCode === 410 || err.statusCode === 404) {
          console.log(`   - Eliminando suscripción inválida/vencida ID ${sub.id}`);
          await pool.query("DELETE FROM push_subscriptions WHERE id=?", [sub.id]);
        }
      }
    }));
  } catch (e) {
    console.warn("Error enviando push:", e.message);
  }
}

/** Enviar push notification de cambio de estado de habitacion */
async function sendRoomPushNotification(updatedRow) {
  const { modulo_id, etiqueta, estado } = updatedRow;
  if (!modulo_id || !etiqueta || !estado) return;

  const estadoLabels = {
    "libre": "LIBRE",
    "ocupado": "OCUPADO",
    "ocupada limpia": "OCUPADA LIMPIA",
    "lista": "LISTA PARA LIMPIEZA",
    "limpieza": "EN LIMPIEZA",
    "inspeccion": "INSPECCION",
    "mantenimiento": "MANTENIMIENTO",
    "repaso": "REPASO"
  };

  const label = estadoLabels[estado] || estado.toUpperCase();
  await sendPushToAll(
    modulo_id + " - " + etiqueta,
    "Estado: " + label,
    "./index.html"
  );
}

io.on("connection", (s)=> {
  console.log("🔌 socket conectado", s.id);

  // Intentar adquirir lock de inspección en tiempo real
  s.on("inspection:enter", (data, callback) => {
    const modulo_id = String(data?.modulo_id || "").trim();
    const etiqueta = String(data?.etiqueta || "").trim();
    const usuario = String(data?.usuario || "Ama de llaves").trim();
    const dept = String(data?.dept || "").trim();

    if (!modulo_id || !etiqueta) {
      if (typeof callback === "function") callback({ ok: false, error: "Datos incompletos" });
      return;
    }

    const k = `${modulo_id}::${etiqueta.toUpperCase()}`;
    const existing = activeInspections.get(k);

    if (existing) {
      // Verificar si el socket anterior sigue conectado
      const prevSocket = io.sockets.sockets.get(existing.socketId);
      const isSameUser = existing.usuario && usuario && existing.usuario.toLowerCase().trim() === usuario.toLowerCase().trim();

      if (prevSocket && prevSocket.connected && !isSameUser) {
        // Habitación ocupada por otro usuario en este preciso instante
        console.log(`⛔ [LOCK RECHAZADO] ${k} ya está siendo inspeccionada por ${existing.usuario}`);
        if (typeof callback === "function") {
          callback({
            ok: false,
            occupiedBy: existing.usuario,
            dept: existing.dept,
            startedAt: existing.startedAt
          });
        }
        return;
      }

      // Si el socket anterior ya no existe o es el mismo usuario refrescando pantalla:
      if (existing.socketId && socketInspections.has(existing.socketId)) {
        socketInspections.get(existing.socketId).delete(k);
      }
    }

    // Conceder lock
    activeInspections.set(k, {
      socketId: s.id,
      modulo_id,
      etiqueta,
      usuario,
      dept,
      startedAt: Date.now()
    });

    if (!socketInspections.has(s.id)) {
      socketInspections.set(s.id, new Set());
    }
    socketInspections.get(s.id).add(k);

    console.log(`🔒 [LOCK ADQUIRIDO] ${k} por ${usuario} (socket: ${s.id})`);

    // Notificar a todos los clientes que la habitación está en inspección activa
    io.emit("inspection:active_change", {
      modulo_id,
      etiqueta,
      usuario,
      dept,
      active: true
    });

    if (typeof callback === "function") {
      callback({ ok: true });
    }
  });

  // Salir de inspección explícitamente
  s.on("inspection:leave", (data) => {
    const modulo_id = String(data?.modulo_id || "").trim();
    const etiqueta = String(data?.etiqueta || "").trim();
    if (!modulo_id || !etiqueta) return;

    const k = `${modulo_id}::${etiqueta.toUpperCase()}`;
    const existing = activeInspections.get(k);

    if (existing && existing.socketId === s.id) {
      activeInspections.delete(k);
      if (socketInspections.has(s.id)) {
        socketInspections.get(s.id).delete(k);
      }
      io.emit("inspection:active_change", {
        modulo_id,
        etiqueta,
        active: false
      });
      console.log(`🔓 [LOCK LIBERADO SOCKET LEAVE] ${k} por ${existing.usuario}`);
    }
  });

  // Al desconectarse el socket, liberar automáticamente cualquier habitación que estuviese inspeccionando
  s.on("disconnect", () => {
    console.log("🔌 socket desconectado", s.id);
    const rooms = socketInspections.get(s.id);
    if (rooms && rooms.size > 0) {
      for (const k of rooms) {
        const item = activeInspections.get(k);
        if (item && item.socketId === s.id) {
          activeInspections.delete(k);
          io.emit("inspection:active_change", {
            modulo_id: item.modulo_id,
            etiqueta: item.etiqueta,
            active: false
          });
          console.log(`🔓 [LOCK LIBERADO POR DESCONEXION] ${k} (era ${item.usuario})`);
        }
      }
      socketInspections.delete(s.id);
    }
  });
});

// ===== START =====
initDB().then(()=>{
  console.log("initDB completed, starting server.listen...");
  server.listen(PORT, HOST, ()=>{
    // Detectar IP local automaticamente
    let lanIp = "127.0.0.1";
    try {
      const ifaces = os.networkInterfaces();
      Object.keys(ifaces).forEach(name => {
        (ifaces[name] || []).forEach(iface => {
          if (iface.family === "IPv4" && !iface.internal) {
            lanIp = iface.address;
          }
        });
      });
    } catch (e) {}

    console.log("-----------------------------------------");
    console.log("🚀 Backend Habitaciones listo");
    console.log(`📍 Local: http://localhost:${PORT}`);
    console.log(`🌐 LAN:   http://${lanIp}:${PORT}`);
    console.log("-----------------------------------------");
  });
}).catch(e=>{
  console.error("❌ No conectó DB:", e.message);
  process.exit(1);
});
