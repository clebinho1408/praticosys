// functions/api/instructors.ts  →  GET|POST|PUT|DELETE /api/instructors
import { getDb, json, error, parseBody, getQuery } from '../_db.js';
import { hasD1CpfHmac } from '../_d1.js';
import { instructors, vehicles, users } from '../../db/schema.js';
import { eq, and } from 'drizzle-orm';
import { hashPassword } from '../_password.js';
import { decryptInstructorPiiSafe, encryptInstructorPii } from '../../db/pii-crypto.js';
import { planInstructorVehicleSync } from '../_instructor-vehicles.js';

export const onRequest: PagesFunction<{ DATABASE_URL: string }> = async ({ request, env }) => {
  try {
    const db = getDb(env as any);
    const method = request.method;
    const query = getQuery(request.url);

    // Colunas garantidas pelo middleware (ensureColumnMigrations)

    if (method === 'GET') {
      const allInstructors = await db.select().from(instructors);
      const allVehicles = await db.select().from(vehicles);
      const data = await Promise.all(allInstructors.map(async (inst: any) => ({
        ...(await decryptInstructorPiiSafe(inst, env as any)),
        vehicles: allVehicles.filter((v: any) => v.instructorId === inst.id),
      })));
      return json(data);
    }

    if (method === 'POST') {
      const body = await parseBody<any>(request);
      const { vehicles: vehiclesList, ...instructorData } = body;
      const newId = crypto.randomUUID();
      const includeCpfHmac = await hasD1CpfHmac(db, 'instrutores');
      const encryptedData = await encryptInstructorPii(instructorData, env as any, { includeCpfHmac });
      const newItem = await db.insert(instructors).values({ id: newId, ...encryptedData }).returning();
      const decryptedItem = await decryptInstructorPiiSafe(newItem[0], env as any);
      let temporaryCredential: { login: string; password: string } | undefined;
      if (instructorData.cpf) {
        const login = instructorData.cpf.replace(/\D/g, '');
        if (login) {
          const password = crypto.randomUUID();
          const created = await db.insert(users).values({
            id: crypto.randomUUID(), name: instructorData.name, login,
            password: await hashPassword(password), forcePasswordChange: true,
            role: 'INSTRUCTOR', instructorId: newId,
          }).onConflictDoNothing().returning({ id: users.id });
          if (created.length) temporaryCredential = { login, password };
        }
      }

      const insertedVehicles: any[] = [];
      if (Array.isArray(vehiclesList)) {
        for (const v of vehiclesList) {
          const vid = crypto.randomUUID();
          const row = {
            id: vid, instructorId: newId, type: v.type === 'MOTO' ? 'MOTO' : 'CAR', brand: v.brand ?? '',
            model: v.model ?? '', plate: v.plate ?? '', active: v.active ?? true,
            transmission: v.transmission || 'MANUAL', accessories: v.accessories || [],
            duploComando: v.duploComando ?? false,
            procuracao: v.procuracao ?? false,
            anoFabricacao: v.anoFabricacao != null && String(v.anoFabricacao).trim() !== '' ? String(v.anoFabricacao).trim() : null,
          };
          await db.insert(vehicles).values(row);
          insertedVehicles.push(row);
        }
      }
      return json({ ...decryptedItem, vehicles: insertedVehicles, ...(temporaryCredential ? { temporaryCredential } : {}) });
    }

    if (method === 'PUT') {
      const body = await parseBody<any>(request);
      const { id, vehicles: vehiclesList, createdAt, updatedAt, ...updates } = body;
      if (!id) return error('ID obrigatório', 400);
      const includeCpfHmac = await hasD1CpfHmac(db, 'instrutores');
      const encryptedUpdates = await encryptInstructorPii(updates, env as any, { includeCpfHmac });
      const targetRow = Object.keys(encryptedUpdates).length > 0
        ? await db.update(instructors).set(encryptedUpdates).where(eq(instructors.id, id)).returning()
        : await db.select().from(instructors).where(eq(instructors.id, id));
      if (!targetRow.length) return error('Instrutor não encontrado', 404);
      const decryptedUpdated = await decryptInstructorPiiSafe(targetRow[0], env as any);

      if (Array.isArray(vehiclesList)) {
        const existingVehicles = await db.select().from(vehicles).where(eq(vehicles.instructorId, id));
        const plan = planInstructorVehicleSync(existingVehicles, vehiclesList, id);
        for (const delId of plan.deleteIds) {
          await db.delete(vehicles).where(and(eq(vehicles.id, delId), eq(vehicles.instructorId, id)));
        }
        for (const upd of plan.updates) {
          await db.update(vehicles).set(upd.values).where(and(eq(vehicles.id, upd.id), eq(vehicles.instructorId, id)));
        }
        for (const ins of plan.inserts) {
          await db.insert(vehicles).values({ id: ins.id, ...ins.values });
        }
      }
      const allVehicles = await db.select().from(vehicles).where(eq(vehicles.instructorId, id));
      return json({ ...decryptedUpdated, vehicles: allVehicles });
    }

    if (method === 'DELETE') {
      const id = query.id;
      if (!id) return error('ID obrigatório', 400);
      await db.delete(vehicles).where(eq(vehicles.instructorId, id));
      await db.delete(instructors).where(eq(instructors.id, id));
      return json({ success: true });
    }

    return error('Method Not Allowed', 405);
  } catch (e: any) {
    return error(e.message ?? 'Erro interno', 500);
  }
};
