import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  sanitizePostgrestFilterValue,
  teacherLogin,
  changeStudentPassword,
} from './supabase';

describe('Supabase security & auth helpers', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('escapa caracteres peligrosos de filtros PostgREST .or()', () => {
    expect(sanitizePostgrestFilterValue('juan.perez,id.neq.0')).toBe('juan.perezid.neq.0');
    expect(sanitizePostgrestFilterValue('SAB-01)(or=true')).toBe('SAB-01ortrue');
    expect(sanitizePostgrestFilterValue(' alumno@cpi.edu ')).toBe('alumno@cpi.edu');
  });

  it('rechaza contraseñas arbitrarias de 6+ caracteres en teacherLogin local', async () => {
    const res = await teacherLogin('alumno@gmail.com', '12345678');
    expect(res.success).toBe(false);

    const resWrongPass = await teacherLogin('profesor@cpi.edu', 'cualquierclave');
    expect(resWrongPass.success).toBe(false);
  });

  it('rechaza contraseñas menores a 8 caracteres en changeStudentPassword', async () => {
    const res = await changeStudentPassword('u_sab_01', '1234567');
    expect(res.success).toBe(false);
    expect(res.error).toContain('8');
  });
});
