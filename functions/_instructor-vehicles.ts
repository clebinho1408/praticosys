export interface InstructorVehicleInput {
  id?: string | null;
  type?: string;
  brand?: string | null;
  model?: string | null;
  plate?: string | null;
  active?: boolean | null;
  transmission?: string | null;
  accessories?: string[] | null;
  duploComando?: boolean | null;
  procuracao?: boolean | null;
  anoFabricacao?: string | number | null;
}

export interface InstructorVehicleValues {
  instructorId: string;
  type: 'CAR' | 'MOTO';
  brand: string;
  model: string;
  plate: string;
  active: boolean;
  transmission: string;
  accessories: string[];
  duploComando: boolean;
  procuracao: boolean;
  anoFabricacao: string | null;
}

export interface VehicleSyncPlan {
  deleteIds: string[];
  updates: Array<{ id: string; values: InstructorVehicleValues }>;
  inserts: Array<{ id: string; values: InstructorVehicleValues }>;
  resultingVehicles: Array<InstructorVehicleValues & { id: string }>;
}

export function planInstructorVehicleSync(
  existingVehicles: Array<{ id: string; instructorId?: string | null }>,
  incomingVehicles: InstructorVehicleInput[],
  instructorId: string,
  generateId: () => string = () => crypto.randomUUID(),
): VehicleSyncPlan {
  const ownedExistingIds = new Set(
    existingVehicles
      .filter((v) => !v.instructorId || v.instructorId === instructorId)
      .map((v) => v.id),
  );

  const keptIds = new Set<string>();
  const updates: VehicleSyncPlan['updates'] = [];
  const inserts: VehicleSyncPlan['inserts'] = [];
  const resultingVehicles: VehicleSyncPlan['resultingVehicles'] = [];

  for (const v of incomingVehicles) {
    if (!v || typeof v !== 'object') continue;
    const rawId = typeof v.id === 'string' ? v.id.trim() : '';
    const isExistingOwned = Boolean(rawId && !rawId.startsWith('temp_') && ownedExistingIds.has(rawId));
    const id = isExistingOwned ? rawId : generateId();

    const anoRaw = v.anoFabricacao != null ? String(v.anoFabricacao).trim() : '';
    const values: InstructorVehicleValues = {
      instructorId,
      type: v.type === 'MOTO' ? 'MOTO' : 'CAR',
      brand: String(v.brand ?? ''),
      model: String(v.model ?? ''),
      plate: String(v.plate ?? ''),
      active: v.active ?? true,
      transmission: v.transmission || 'MANUAL',
      accessories: Array.isArray(v.accessories) ? v.accessories : [],
      duploComando: Boolean(v.duploComando),
      procuracao: Boolean(v.procuracao),
      anoFabricacao: anoRaw || null,
    };

    if (isExistingOwned) {
      keptIds.add(id);
      updates.push({ id, values });
    } else {
      inserts.push({ id, values });
    }
    resultingVehicles.push({ id, ...values });
  }

  const deleteIds = [...ownedExistingIds].filter((id) => !keptIds.has(id));
  return { deleteIds, updates, inserts, resultingVehicles };
}
