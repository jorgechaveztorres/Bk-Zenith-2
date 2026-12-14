/**
 * Archivos de la admisión de vehículos: fotos y documentos privados.
 * Se guardan bajo uploads/driver-docs/vehicles/<vehicleId>/ con rutas relativas
 * a UPLOAD_ROOT, el mismo formato que usa driver_taxi_checklist.
 */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { UPLOAD_ROOT } from './driver-documents.service';
import { HttpError } from './http-error';

export const PHOTO_MIME: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
export const DOC_MIME: Record<string, string> = { ...PHOTO_MIME, 'application/pdf': 'pdf' };
export const MAX_FILE_BYTES = 5 * 1024 * 1024;

export interface IncomingFile {
  buffer: Buffer;
  mimetype: string;
  size: number;
}

export const sha256 = (buf: Buffer): string => crypto.createHash('sha256').update(buf).digest('hex');

const SAFE_ID = /^[a-zA-Z0-9_-]+$/;

/** Revisa tipo, tamaño y firma del archivo (no confía solo en el mimetype que manda el cliente). */
export const assertFile = (file: IncomingFile | undefined, allowed: Record<string, string>): IncomingFile => {
  if (!file || !file.buffer?.length) throw new HttpError(400, 'Falta el archivo.');
  if (file.size > MAX_FILE_BYTES) throw new HttpError(400, 'El archivo pesa más de 5 MB.');
  if (!allowed[file.mimetype]) throw new HttpError(400, allowed['application/pdf'] ? 'Solo se aceptan JPG, PNG, WEBP o PDF.' : 'Solo se aceptan fotos JPG, PNG o WEBP.');
  const b = file.buffer;
  const ok =
    (file.mimetype === 'image/jpeg' && b[0] === 0xff && b[1] === 0xd8) ||
    (file.mimetype === 'image/png' && b[0] === 0x89 && b[1] === 0x50) ||
    (file.mimetype === 'image/webp' && b.slice(8, 12).toString('ascii') === 'WEBP') ||
    (file.mimetype === 'application/pdf' && b.slice(0, 4).toString('ascii') === '%PDF');
  if (!ok) throw new HttpError(400, 'El archivo no parece ser lo que dice ser.');
  return file;
};

/** Guarda el archivo y devuelve la ruta relativa a UPLOAD_ROOT. */
export const storeVehicleFile = (vehicleId: string, prefix: string, file: IncomingFile, allowed: Record<string, string>): string => {
  if (!SAFE_ID.test(vehicleId) || !SAFE_ID.test(prefix)) throw new HttpError(400, 'Id inválido.');
  const dir = path.join(UPLOAD_ROOT, 'vehicles', vehicleId);
  fs.mkdirSync(dir, { recursive: true });
  const name = `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}.${allowed[file.mimetype]}`;
  fs.writeFileSync(path.join(dir, name), file.buffer);
  return `vehicles/${vehicleId}/${name}`;
};

/** Ruta absoluta de un archivo guardado, sin salirse de UPLOAD_ROOT. */
export const resolveStored = (relative: string): string => {
  const full = path.resolve(UPLOAD_ROOT, relative);
  if (!full.startsWith(UPLOAD_ROOT + path.sep) || !fs.existsSync(full)) throw new HttpError(404, 'Archivo no encontrado.');
  return full;
};

/** Copia un archivo (p. ej. la foto del DNI de identidad) al formato de rutas del checklist TAXI. */
export const copyIntoDriverTaxiDir = (sourceFull: string, driverId: string, prefix: string): string => {
  if (!SAFE_ID.test(driverId)) throw new HttpError(400, 'Id inválido.');
  const dir = path.join(UPLOAD_ROOT, driverId, 'taxi');
  fs.mkdirSync(dir, { recursive: true });
  const ext = path.extname(sourceFull) || '.jpg';
  const name = `${prefix}_${crypto.randomBytes(4).toString('hex')}${ext}`;
  fs.copyFileSync(sourceFull, path.join(dir, name));
  return `${driverId}/taxi/${name}`;
};

// ---------------------------------------------------------------- VIN cifrado
// AES-256-GCM con VEHICLE_VIN_KEY (32 bytes en hex o base64). Sin clave: solo se guardan los 4 últimos.
const vinKey = (): Buffer | null => {
  const raw = process.env.VEHICLE_VIN_KEY || '';
  if (!raw) return null;
  const buf = /^[0-9a-f]{64}$/i.test(raw) ? Buffer.from(raw, 'hex') : Buffer.from(raw, 'base64');
  return buf.length === 32 ? buf : null;
};

export const encryptVin = (vin: string): Buffer | null => {
  const key = vinKey();
  if (!key) return null;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(vin, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), enc]);
};

export const decryptVin = (blob: Buffer | null): string | null => {
  const key = vinKey();
  if (!key || !blob || blob.length < 29) return null;
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, blob.subarray(0, 12));
    decipher.setAuthTag(blob.subarray(12, 28));
    return Buffer.concat([decipher.update(blob.subarray(28)), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
};
