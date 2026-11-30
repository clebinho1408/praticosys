import test from 'node:test';
import assert from 'node:assert/strict';
import * as schema from '../db/schema.js';
import { planInstructorVehicleSync } from '../functions/_instructor-vehicles.js';
import { sanitizeMutation } from '../functions/_access-policy.js';
import { buildInstructorDeleteMessage } from '../artifacts/praticosys/src/lib/instructorDeleteMessage.js';

test('planInstructorVehicleSync deletes removed cars and motorcycles and inserts new temp_ vehicles', () => {
  const existing = [
    { id: 'veh-car-1', instructorId: 'inst-1' },
    { id: 'veh-moto-1', instructorId: 'inst-1' },
    { id: 'veh-other', instructorId: 'inst-2' },
  ];
  let seq = 0;
  const plan = planInstructorVehicleSync(
    existing,
    [
      { id: 'veh-moto-1', type: 'MOTO', brand: 'HONDA', model: 'CG 160', plate: 'ABC1D23', active: true },
      { id: 'temp_1234', type: 'CAR', brand: 'FIAT', model: 'MOBI', plate: 'XYZ9K88', active: true, duploComando: true },
    ],
    'inst-1',
    () => `new-veh-${++seq}`,
  );

  assert.deepEqual(plan.deleteIds, ['veh-car-1']);
  assert.equal(plan.updates.length, 1);
  assert.equal(plan.updates[0].id, 'veh-moto-1');
  assert.equal(plan.inserts.length, 1);
  assert.equal(plan.inserts[0].id, 'new-veh-1');
  assert.equal(plan.inserts[0].values.duploComando, true);
  assert.equal(plan.resultingVehicles.length, 2);
});

test('planInstructorVehicleSync deletes all owned vehicles when incoming list is empty', () => {
  const existing = [
    { id: 'veh-car-1', instructorId: 'inst-1' },
    { id: 'veh-moto-1', instructorId: 'inst-1' },
  ];
  const plan = planInstructorVehicleSync(existing, [], 'inst-1');
  assert.deepEqual(plan.deleteIds.sort(), ['veh-car-1', 'veh-moto-1']);
  assert.equal(plan.updates.length, 0);
  assert.equal(plan.inserts.length, 0);
});

test('sanitizeMutation accepts vehicle-only instructor updates and legacy vehicle fields', () => {
  const cleaned = sanitizeMutation('instructors', {
    id: 'inst-1',
    vehicles: [
      {
        id: 'veh-1',
        type: 'MOTO',
        brand: 'YAMAHA',
        model: 'FAZER',
        plate: 'MOT1A23',
        active: true,
        transmission: '',
        anoFabricacao: 2021,
      },
    ],
  }, schema);
  assert.equal(cleaned.id, 'inst-1');
  assert.equal(cleaned.vehicles.length, 1);
  assert.equal(cleaned.vehicles[0].anoFabricacao, 2021);
});

test('buildInstructorDeleteMessage includes the instructor full name and falls back when empty', () => {
  const withName = buildInstructorDeleteMessage('  CARLOS EDUARDO OLIVEIRA SANTOS  ');
  assert.equal(withName.fullName, 'CARLOS EDUARDO OLIVEIRA SANTOS');
  assert.equal(
    withName.plainText,
    'Tem certeza que deseja remover o instrutor CARLOS EDUARDO OLIVEIRA SANTOS? Todos os veículos vinculados também serão removidos.',
  );

  const blank = buildInstructorDeleteMessage('   ');
  assert.equal(blank.fullName, null);
  assert.equal(
    blank.plainText,
    'Tem certeza que deseja remover este instrutor? Todos os veículos vinculados também serão removidos.',
  );
});
