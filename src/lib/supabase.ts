import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { PortalUser, GroupId, TareaSemanal } from '../features/portal/types';
import { getPortalDB, findStudentByIdentifier, KNOWN_STUDENT_EMAILS } from '../features/portal/db';

// Variables de entorno públicas de Supabase para Astro
const supabaseUrl = import.meta.env.PUBLIC_SUPABASE_URL || '';
const supabaseAnonKey = import.meta.env.PUBLIC_SUPABASE_ANON_KEY || '';

// Escapa valores antes de interpolarlos en filtros PostgREST .or(...)
export function sanitizePostgrestFilterValue(value: string): string {
  return value.trim().replace(/[^a-zA-Z0-9._@-]/g, '');
}

export const isSupabaseConfigured = (): boolean => {
  return Boolean(supabaseUrl && supabaseAnonKey && supabaseUrl.startsWith('http') && !supabaseUrl.includes('tu-proyecto'));
};

export const supabase: SupabaseClient | null = isSupabaseConfigured()
  ? createClient(supabaseUrl, supabaseAnonKey)
  : null;

export interface SupabaseAuthResult {
  success: boolean;
  error?: string;
  user?: PortalUser;
}

export interface StudentKardexItem {
  moduloId: number;
  nombre: string;
  orden: number;
  calificacion: number | null;
  actualizadaEn?: string;
}

// ==============================================================================
// 1. AUTENTICACIÓN DE DOCENTE (SUPABASE AUTH)
// ==============================================================================

/**
 * Autenticación oficial de docente mediante Supabase Auth con correo y contraseña.
 * Incluye fallback local si las credenciales de Supabase aún no están configuradas en .env.
 */
export async function teacherLogin(email: string, pass: string): Promise<SupabaseAuthResult> {
  const cleanEmail = email.trim().toLowerCase();
  const cleanPass = pass.trim();

  if (isSupabaseConfigured() && supabase) {
    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email: cleanEmail,
        password: cleanPass,
      });

      if (error) {
        return { success: false, error: error.message };
      }

      return {
        success: true,
        user: {
          id: data.user?.id || 'u_prof',
          nombre: data.user?.user_metadata?.nombre || 'Ing. Joel Josafat Hernández Saucedo',
          rol: 'profesor',
        },
      };
    } catch (err: any) {
      return {
        success: false,
        error: err?.message || 'Error de conexión con el servidor Supabase',
      };
    }
  }

  // Fallback local solo en desarrollo cuando Supabase no está configurado
  if (!import.meta.env.DEV) {
    return {
      success: false,
      error: 'El servicio de autenticación no está disponible.',
    };
  }

  const isTeacherRole =
    cleanEmail.includes('prof') ||
    cleanEmail.includes('docente') ||
    cleanEmail.includes('joel') ||
    cleanEmail.includes('cpi');

  const isValidPass =
    cleanPass === 'profesor' ||
    cleanPass === 'cpi2026' ||
    cleanPass === 'docente';

  if (isTeacherRole && isValidPass) {
    return {
      success: true,
      user: {
        id: 'u_prof',
        nombre: 'Ing. Joel Josafat Hernández Saucedo',
        rol: 'profesor',
      },
    };
  }

  return {
    success: false,
    error: 'Credenciales inválidas. Verifica tu correo y contraseña.',
  };
}

/**
 * Cierre de sesión de docente en Supabase
 */
export async function teacherLogout(): Promise<void> {
  if (isSupabaseConfigured() && supabase) {
    try {
      await supabase.auth.signOut();
    } catch (e) {
      console.warn('Error al cerrar sesión en Supabase:', e);
    }
  }
}

// ==============================================================================
// 2. AUTENTICACIÓN PROPIA DE ALUMNOS (BCRYPT EN POSTGRESQL VÍA RPC)
// ==============================================================================

/**
 * Iniciar sesión de alumno mediante Supabase Auth nativo (auth.users con email)
 * o mediante fallback RPC/local para login híbrido con username o matrícula.
 */
export async function studentLogin(usernameOrEmail: string, pass: string): Promise<SupabaseAuthResult> {
  const cleanIdentifier = usernameOrEmail.trim().toLowerCase();
  const cleanPass = pass.trim();

  if (!cleanIdentifier || !cleanPass) {
    return { success: false, error: 'Ingresa tu correo o usuario y contraseña.' };
  }

  // 1. Identificar al alumno en catálogo (soporta email, username, matrícula o ID)
  let student = findStudentByIdentifier(cleanIdentifier);

  // Si no se encontró de forma local y Supabase está configurado, consultar en la tabla remota
  if (!student && isSupabaseConfigured() && supabase) {
    try {
      const { data: remoteRows } = await supabase
        .from('alumnos')
        .select('id, username, nombre_completo, clase, grupo, matricula, debe_cambiar_password')
        .eq('activo', true);

      if (remoteRows) {
        const match = remoteRows.find((r: any) =>
          (r.username && r.username.toLowerCase() === cleanIdentifier) ||
          (r.matricula && r.matricula.toLowerCase() === cleanIdentifier) ||
          (cleanIdentifier.includes('@') && (
            (KNOWN_STUDENT_EMAILS[r.id] && KNOWN_STUDENT_EMAILS[r.id].toLowerCase() === cleanIdentifier) ||
            r.username.toLowerCase() === cleanIdentifier.split('@')[0]
          ))
        );
        if (match) {
          const matchedGrupo = ((match.clase || match.grupo || 'sabado') as GroupId);
          student = {
            id: match.id,
            username: match.username,
            nombre: match.nombre_completo,
            rol: 'alumno',
            grupo: matchedGrupo,
            clase: matchedGrupo,
            matricula: match.matricula,
            email: KNOWN_STUDENT_EMAILS[match.id] || (cleanIdentifier.includes('@') ? cleanIdentifier : undefined),
            debeCambiarPassword: Boolean(match.debe_cambiar_password),
          };
        }
      }
    } catch (e) {
      console.warn('Error al consultar alumnos remotos:', e);
    }
  }

  const grupo: GroupId = ((student?.grupo || student?.clase || (cleanIdentifier.includes('dom') || student?.matricula?.startsWith('DOM') ? 'domingo' : 'sabado')) as GroupId);
  
  // Acepta tanto 'sabcpi' como 'domcpi' como contraseñas provisionales válidas de primer ingreso
  const isProvisionalPass = cleanPass.toLowerCase() === 'sabcpi' || cleanPass.toLowerCase() === 'domcpi';

  // Determinar correo para Supabase Auth nativo
  let emailToAuth = cleanIdentifier.includes('@') ? cleanIdentifier : (student?.email || '');

  // 2. Si Supabase está configurado, intentar autenticación nativa
  if (isSupabaseConfigured() && supabase) {
    let authUser: any = null;

    // 2.1 Si tenemos un correo válido, intentar Supabase Auth nativo (auth.users)
    if (emailToAuth) {
      try {
        const { data, error } = await supabase.auth.signInWithPassword({
          email: emailToAuth,
          password: cleanPass,
        });

        if (!error && data?.user) {
          authUser = data.user;
        } else if (error && isProvisionalPass) {
          // Si falló el login inicial y el alumno ingresó su contraseña provisional ('sabcpi' o 'domcpi'),
          // auto-provisionar la cuenta de inmediato en Supabase Auth mediante signUp (JIT provisioning)
          try {
            const { data: signUpData, error: signUpError } = await supabase.auth.signUp({
              email: emailToAuth,
              password: cleanPass,
              options: {
                data: {
                  nombre: student?.nombre || emailToAuth,
                  matricula: student?.matricula || '',
                  grupo: grupo,
                  clase: grupo,
                  username: student?.username || emailToAuth.split('@')[0],
                  rol: 'alumno',
                  debe_cambiar_password: true,
                },
              },
            });

            if (!signUpError && signUpData?.user) {
              authUser = signUpData.user;
              if (!signUpData.session) {
                const retry = await supabase.auth.signInWithPassword({
                  email: emailToAuth,
                  password: cleanPass,
                });
                if (retry.data?.user) {
                  authUser = retry.data.user;
                }
              }
            }
          } catch (signUpErr) {
            console.warn('Auto-provisión Supabase Auth no disponible:', signUpErr);
          }
        }
      } catch (authErr) {
        console.warn('Error en conexión Supabase Auth:', authErr);
      }
    }

    // 2.2 Si Supabase Auth autenticó al usuario, retornar la sesión conectada
    if (authUser) {
      const db = getPortalDB();
      const profile = student || db.usuarios.find(u =>
        (u.email && u.email.toLowerCase() === emailToAuth) ||
        u.id === authUser.id ||
        (authUser.user_metadata?.matricula && u.matricula === authUser.user_metadata.matricula)
      );

      const resolvedGrupo = ((authUser.user_metadata?.grupo || profile?.grupo || profile?.clase || grupo) as GroupId);
      const debeCambiar = isProvisionalPass || Boolean(authUser.user_metadata?.debe_cambiar_password ?? profile?.debeCambiarPassword ?? true);

      return {
        success: true,
        user: {
          id: profile?.id || authUser.id,
          username: authUser.user_metadata?.username || profile?.username || emailToAuth.split('@')[0],
          email: emailToAuth,
          nombre: authUser.user_metadata?.nombre || profile?.nombre || emailToAuth,
          rol: 'alumno',
          grupo: resolvedGrupo,
          clase: resolvedGrupo,
          matricula: authUser.user_metadata?.matricula || profile?.matricula || '',
          debeCambiarPassword: debeCambiar,
        },
      };
    }

    // 2.3 Intentar RPC login_alumno si existe (pasando username para tolerar si falta columna email)
    const lookupForRpc = student?.username || (cleanIdentifier.includes('@') ? '' : cleanIdentifier);
    if (lookupForRpc) {
      try {
        const { data, error } = await supabase.rpc('login_alumno', {
          p_username: lookupForRpc,
          p_password: cleanPass,
        });

        if (!error && data && data.ok) {
          return {
            success: true,
            user: {
              id: data.alumno_id,
              username: data.username,
              email: data.email || emailToAuth || undefined,
              nombre: data.nombre_completo,
              rol: 'alumno',
              grupo: ((data.clase || data.grupo) as GroupId) || grupo,
              clase: ((data.clase || data.grupo) as GroupId) || grupo,
              matricula: data.matricula,
              debeCambiarPassword: Boolean(data.debe_cambiar_password),
            },
          };
        }
      } catch (rpcErr) {
        console.warn('RPC login_alumno no disponible:', rpcErr);
      }
    }
  }

  // 3. Respaldo offline solo cuando Supabase no está configurado
  if (!isSupabaseConfigured() && student && isProvisionalPass) {
    return {
      success: true,
      user: {
        id: student.id,
        username: student.username,
        email: emailToAuth || student.email,
        nombre: student.nombre,
        rol: 'alumno',
        grupo: grupo,
        clase: grupo,
        matricula: student.matricula,
        debeCambiarPassword: true,
      },
    };
  }

  // 4. Credenciales no válidas
  return {
    success: false,
    error: 'Correo o contraseña incorrectos. Verifica que tu correo esté bien escrito y usa tu contraseña provisional.',
  };
}

/**
 * Cambio de contraseña del alumno (desactiva debe_cambiar_password)
 * Actualiza tanto en Supabase Auth nativo como en RPC si está configurado.
 */
export async function changeStudentPassword(alumnoId: string, nuevaPass: string): Promise<{ success: boolean; error?: string }> {
  if (nuevaPass.trim().length < 8) {
    return { success: false, error: 'La nueva contraseña debe tener al menos 8 caracteres' };
  }

  const cleanPass = nuevaPass.trim();

  if (isSupabaseConfigured() && supabase) {
    // 1. Si hay sesión activa en Supabase Auth, actualizar con updateUser
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      if (sessionData?.session?.user) {
        const { error } = await supabase.auth.updateUser({
          password: cleanPass,
          data: { debe_cambiar_password: false },
        });
        if (!error) {
          return { success: true };
        }
      }
    } catch (e) {
      console.warn('Error en supabase.auth.updateUser:', e);
    }

    // 2. Intentar vía RPC cambiar_password
    try {
      const { data, error } = await supabase.rpc('cambiar_password', {
        p_alumno_id: alumnoId,
        p_nueva: cleanPass,
      });

      if (!error && data?.ok) {
        return { success: true };
      }
    } catch (err: any) {
      console.warn('Error en RPC cambiar_password:', err);
    }

    return {
      success: false,
      error: 'No se pudo actualizar la contraseña en el servidor. Intenta de nuevo.',
    };
  }

  return { success: true };
}

/**
 * Consulta la lista real de alumnos desde Supabase con tolerancia a esquemas sin columna email.
 */
export async function fetchStudentsFromSupabase(): Promise<PortalUser[] | null> {
  if (!isSupabaseConfigured() || !supabase) return null;

  try {
    // 1. Intentar vía RPC obtener_alumnos (evita problemas de RLS y no expone password_hash)
    const { data: rpcData, error: rpcError } = await supabase.rpc('obtener_alumnos');
    let data = !rpcError && Array.isArray(rpcData) ? rpcData : null;

    // 2. Fallback a consulta directa sobre la tabla si la RPC no existe aún
    if (!data) {
      let tableData: any[] | null = null;
      let tableError: any = null;

      const direct = await supabase
        .from('alumnos')
        .select('id, username, email, nombre_completo, clase, grupo, matricula, debe_cambiar_password')
        .eq('activo', true)
        .order('matricula', { ascending: true });

      tableData = direct.data;
      tableError = direct.error;

      // Si la columna email aún no existe en la tabla remota de Supabase, consultar sin esa columna
      if (tableError && tableError.message?.toLowerCase().includes('email')) {
        const fallback = await supabase
          .from('alumnos')
          .select('id, username, nombre_completo, clase, grupo, matricula, debe_cambiar_password')
          .eq('activo', true)
          .order('matricula', { ascending: true });
        tableData = fallback.data;
        tableError = fallback.error;
      }

      if (tableError || !tableData) throw tableError;
      data = tableData;
    }

    const db = getPortalDB();
    return data.map((item: any) => {
      // Si el item no traía email, buscarlo en la base local del portal
      const localMatch = db.usuarios.find(u =>
        (u.username && u.username.toLowerCase() === item.username?.toLowerCase()) ||
        (u.matricula && u.matricula.toLowerCase() === item.matricula?.toLowerCase())
      );

      return {
        id: item.id,
        username: item.username,
        email: item.email || localMatch?.email || undefined,
        nombre: item.nombre_completo,
        rol: 'alumno' as const,
        grupo: ((item.clase || item.grupo) as GroupId) || 'sabado',
        clase: ((item.clase || item.grupo) as GroupId) || 'sabado',
        matricula: item.matricula,
        debeCambiarPassword: Boolean(item.debe_cambiar_password),
      };
    });
  } catch (e) {
    console.warn('Error al obtener alumnos desde Supabase:', e);
    return null;
  }
}

/**
 * Registra o aprovisiona a los alumnos en el sistema nativo de Supabase Auth (auth.users).
 * Permite que los alumnos inicien sesión directamente con supabase.auth.signInWithPassword.
 */
export async function provisionStudentsInSupabaseAuth(
  students: Array<{ email: string; nombre: string; matricula?: string; username?: string; grupo?: string }>
): Promise<{ provisioned: number; alreadyRegistered: number; errors: string[] }> {
  const result = { provisioned: 0, alreadyRegistered: 0, errors: [] as string[] };
  if (!isSupabaseConfigured() || !supabase) return result;

  for (const st of students) {
    if (!st.email) continue;
    const cleanEmail = st.email.trim().toLowerCase();
    const defaultPass = st.grupo === 'domingo' ? 'domcpi' : 'sabcpi';

    try {
      const { data, error } = await supabase.auth.signUp({
        email: cleanEmail,
        password: defaultPass,
        options: {
          data: {
            nombre: st.nombre,
            matricula: st.matricula || '',
            username: st.username || cleanEmail.split('@')[0],
            grupo: st.grupo || 'sabado',
            clase: st.grupo || 'sabado',
            rol: 'alumno',
            debe_cambiar_password: true,
          },
        },
      });

      if (error) {
        const msg = error.message.toLowerCase();
        if (msg.includes('already') || msg.includes('registered') || msg.includes('exists')) {
          result.alreadyRegistered++;
        } else {
          result.errors.push(`${cleanEmail}: ${error.message}`);
        }
      } else if (data?.user) {
        result.provisioned++;
      }
    } catch (err: any) {
      result.errors.push(`${cleanEmail}: ${err?.message || 'Error de red'}`);
    }
  }

  return result;
}

/**
 * Actualiza el correo de un alumno en Supabase si aún no tiene o se sincroniza
 */
export async function updateRemoteStudentEmail(matriculaOrUsername: string, email: string): Promise<boolean> {
  if (!isSupabaseConfigured() || !supabase) return false;
  try {
    const cleanEmail = email.trim().toLowerCase();
    const safeLower = sanitizePostgrestFilterValue(matriculaOrUsername.toLowerCase());
    const safeRaw = sanitizePostgrestFilterValue(matriculaOrUsername);
    if (!safeLower) return false;
    const { error } = await supabase
      .from('alumnos')
      .update({ email: cleanEmail })
      .or(`username.eq.${safeLower},matricula.eq.${safeRaw}`);
    return !error;
  } catch (e) {
    console.warn('Error al actualizar correo en Supabase:', e);
    return false;
  }
}

/**
 * Sincroniza en lote una lista de correos actualizados hacia Supabase
 */
export async function batchSyncStudentEmails(
  updates: Array<{ matricula?: string; username?: string; email: string }>
): Promise<{ successCount: number; errors: string[] }> {
  const result = { successCount: 0, errors: [] as string[] };
  if (!isSupabaseConfigured() || !supabase) return result;

  for (const item of updates) {
    try {
      const cleanEmail = item.email.trim().toLowerCase();
      let query = supabase.from('alumnos').update({ email: cleanEmail });
      if (item.matricula) {
        query = query.eq('matricula', item.matricula.trim());
      } else if (item.username) {
        query = query.eq('username', item.username.trim().toLowerCase());
      }
      const { error } = await query;
      if (error) {
        result.errors.push(`${item.matricula || item.username}: ${error.message}`);
      } else {
        result.successCount++;
      }
    } catch (err: any) {
      result.errors.push(`${item.matricula || item.username}: ${err?.message || 'Error desconocido'}`);
    }
  }

  return result;
}

/**
 * Consulta todas las calificaciones desde Supabase (vía RPC o tabla directa)
 */
export async function fetchRemoteGradesForGroup(): Promise<Record<string, Record<string, number>> | null> {
  if (!isSupabaseConfigured() || !supabase) return null;

  try {
    // 1. Intentar vía RPC
    const { data: rpcData, error: rpcError } = await supabase.rpc('obtener_calificaciones');
    let data = !rpcError && Array.isArray(rpcData) ? rpcData : null;

    // 2. Fallback a tabla directa
    if (!data) {
      const { data: tableData, error: tableError } = await supabase
        .from('calificaciones')
        .select('alumno_id, modulo_id, calificacion');

      if (tableError || !tableData) throw tableError;
      data = tableData;
    }

    const result: Record<string, Record<string, number>> = {};
    for (const row of data) {
      if (!result[row.alumno_id]) result[row.alumno_id] = {};
      result[row.alumno_id][`m${row.modulo_id}`] = Number(row.calificacion);
    }
    return result;
  } catch (e) {
    console.warn('Error al obtener calificaciones desde Supabase:', e);
    return null;
  }
}

// ==============================================================================
// 3. GESTIÓN DE CALIFICACIONES (11 MÓDULOS)
// ==============================================================================

/**
 * Consulta el Kardex completo de un alumno (los 11 módulos y sus notas finales)
 */
export async function fetchStudentKardex(alumnoIdOrUsername: string): Promise<StudentKardexItem[] | null> {
  if (!isSupabaseConfigured() || !supabase) return null;

  try {
    let targetId = alumnoIdOrUsername;
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(alumnoIdOrUsername);
    if (!isUuid) {
      const safeLower = sanitizePostgrestFilterValue(alumnoIdOrUsername.toLowerCase());
      const safeRaw = sanitizePostgrestFilterValue(alumnoIdOrUsername);
      const { data: st } = safeLower
        ? await supabase
            .from('alumnos')
            .select('id')
            .or(`username.eq.${safeLower},matricula.eq.${safeRaw}`)
            .maybeSingle()
        : { data: null };
      if (st?.id) {
        targetId = st.id;
      }
    }

    // 1. Obtener los 11 módulos ordenados
    const { data: modulos, error: modError } = await supabase
      .from('modulos')
      .select('id, nombre, orden')
      .order('orden', { ascending: true });

    if (modError || !modulos) throw modError;

    // 2. Obtener las calificaciones del alumno
    const { data: califs, error: calError } = await supabase
      .from('calificaciones')
      .select('modulo_id, calificacion, actualizada_en')
      .eq('alumno_id', targetId);

    if (calError) throw calError;

    const gradesMap = new Map<number, { calificacion: number; actualizada_en: string }>();
    califs?.forEach((c: any) => gradesMap.set(c.modulo_id, { calificacion: Number(c.calificacion), actualizada_en: c.actualizada_en }));

    return modulos.map((m: any) => {
      const record = gradesMap.get(m.id);
      return {
        moduloId: m.id,
        nombre: m.nombre,
        orden: m.orden,
        calificacion: record ? record.calificacion : null,
        actualizadaEn: record ? record.actualizada_en : undefined,
      };
    });
  } catch (e) {
    console.warn('Error al consultar Kardex en Supabase:', e);
    return null;
  }
}

/**
 * Guarda o actualiza una calificación por módulo para un alumno.
 * Soporta identificador por UUID, username o matrícula mediante RPC segura o upsert.
 */
export async function saveRemoteGrade(
  param1: string,
  param2: number | string,
  param3?: number | string | null,
  param4?: number | null
): Promise<boolean> {
  if (!isSupabaseConfigured() || !supabase) return false;

  let identifier = param1;
  let moduloId: number = 1;
  let calificacion: number | null = null;

  if (typeof param2 === 'number') {
    moduloId = param2;
    calificacion = (typeof param3 === 'number' || param3 === null) ? param3 : null;
  } else if (typeof param2 === 'string' && typeof param3 === 'string') {
    // Invocación estándar: saveRemoteGrade(grupo, studentId, modKey, numVal)
    identifier = param2;
    moduloId = parseInt(param3.replace(/\D/g, ''), 10) || 1;
    calificacion = (typeof param4 === 'number' || param4 === null) ? param4 : null;
  }

  try {
    // 1. Intentar RPC de seguridad definer guardar_calificacion_alumno
    const { data: rpcRes, error: rpcErr } = await supabase.rpc('guardar_calificacion_alumno', {
      p_identificador: identifier,
      p_modulo_id: moduloId,
      p_calificacion: calificacion,
    });

    if (!rpcErr && rpcRes && rpcRes.ok) {
      return true;
    }

    // 2. Fallback a upsert directo si la RPC no existe aún
    let alumnoId = identifier;
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(identifier);
    if (!isUuid) {
      const safeLower = sanitizePostgrestFilterValue(identifier.toLowerCase());
      const safeRaw = sanitizePostgrestFilterValue(identifier);
      const { data: stRow } = safeLower
        ? await supabase
            .from('alumnos')
            .select('id')
            .or(`username.eq.${safeLower},matricula.eq.${safeRaw}`)
            .maybeSingle()
        : { data: null };
      if (stRow?.id) alumnoId = stRow.id;
    }

    if (calificacion === null) {
      const { error } = await supabase
        .from('calificaciones')
        .delete()
        .eq('alumno_id', alumnoId)
        .eq('modulo_id', moduloId);
      return !error;
    }

    const { error } = await supabase
      .from('calificaciones')
      .upsert({
        alumno_id: alumnoId,
        modulo_id: moduloId,
        calificacion: calificacion,
        actualizada_en: new Date().toISOString(),
      }, { onConflict: 'alumno_id,modulo_id' });

    return !error;
  } catch (e) {
    console.warn('Error al guardar calificación:', e);
    return false;
  }
}

/**
 * Carga masiva de calificaciones desde Excel / JSON vía RPC 'upsert_calificaciones_batch'
 * Formato esperado: [{ username: "juan", modulo_id: 1, calificacion: 95.0 }, ...]
 */
export async function batchUploadGradesFromExcel(
  filas: Array<{ username: string; modulo_id: number; calificacion: number }>
): Promise<{ success: boolean; procesados?: number; error?: string }> {
  if (!isSupabaseConfigured() || !supabase) {
    return { success: false, error: 'Supabase no está configurado.' };
  }

  try {
    const { data, error } = await supabase.rpc('upsert_calificaciones_batch', {
      p_filas: filas,
    });

    if (error) return { success: false, error: error.message };

    return {
      success: true,
      procesados: data?.registros_procesados || filas.length,
    };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Error en carga masiva' };
  }
}

// ==============================================================================
// 4. CONTROL DE GRUPOS Y AVANCE SEMANAL EN TIEMPO REAL
// ==============================================================================

export interface RemoteGroupItem {
  id: string;
  nombre: string;
  dia: string;
  horario: string;
  semana_actual: number;
  actualizada_en?: string;
}

/**
 * Consulta la configuración de grupos y semana de avance desde Supabase.
 */
export async function fetchRemoteGroups(): Promise<RemoteGroupItem[] | null> {
  if (!isSupabaseConfigured() || !supabase) return null;

  try {
    // 1. Intentar vía RPC
    const { data: rpcData, error: rpcError } = await supabase.rpc('obtener_grupos');
    if (!rpcError && Array.isArray(rpcData) && rpcData.length > 0) {
      return rpcData;
    }

    // 2. Fallback a consulta directa sobre la tabla public.grupos
    const { data, error } = await supabase
      .from('grupos')
      .select('id, nombre, dia, horario, semana_actual, actualizada_en');

    if (error || !data) return null;
    return data;
  } catch (e) {
    console.warn('Error al consultar grupos en Supabase:', e);
    return null;
  }
}

/**
 * Actualiza la semana activa de un grupo en Supabase para sincronización en tiempo real.
 */
export async function saveRemoteWeek(groupId: 'sabado' | 'domingo', semana: number): Promise<boolean> {
  if (!isSupabaseConfigured() || !supabase) return false;

  const cleanGroup = groupId.trim().toLowerCase();
  const validWeek = Math.max(1, Math.min(54, semana));

  try {
    // 1. Intentar RPC
    const { data: rpcRes, error: rpcErr } = await supabase.rpc('actualizar_semana_grupo', {
      p_grupo: cleanGroup,
      p_semana: validWeek,
    });

    if (!rpcErr && rpcRes && rpcRes.ok) {
      return true;
    }

    // 2. Fallback a update directo
    const { error } = await supabase
      .from('grupos')
      .upsert({
        id: cleanGroup,
        nombre: cleanGroup === 'sabado' ? 'Clase Sábado' : 'Clase Domingo',
        dia: cleanGroup === 'sabado' ? 'Sábado' : 'Domingo',
        horario: '09:00 – 13:00 h',
        semana_actual: validWeek,
        actualizada_en: new Date().toISOString(),
      }, { onConflict: 'id' });

    return !error;
  } catch (e) {
    console.warn('Error al actualizar semana remota en Supabase:', e);
    return false;
  }
}

// ==============================================================================
// 5. GESTIÓN DE TAREAS SEMANALES (TEÓRICAS Y DE INVESTIGACIÓN)
// ==============================================================================

/**
 * Consulta todas las tareas asignadas desde Supabase.
 */
export async function fetchRemoteTasks(): Promise<TareaSemanal[] | null> {
  if (!isSupabaseConfigured() || !supabase) return null;

  try {
    const { data: rpcData, error: rpcError } = await supabase.rpc('obtener_tareas');
    let data = !rpcError && Array.isArray(rpcData) ? rpcData : null;

    if (!data) {
      const { data: tableData, error: tableError } = await supabase
        .from('tareas')
        .select('id, grupo, semana, titulo, descripcion, fecha_entrega, actualizada_en');

      if (tableError || !tableData) return null;
      data = tableData;
    }

    return data.map((item: any) => ({
      id: item.id || `${item.grupo}-${item.semana}`,
      grupo: item.grupo as GroupId,
      semana: Number(item.semana),
      titulo: item.titulo,
      descripcion: item.descripcion,
      fechaEntrega: item.fecha_entrega,
      actualizadaEn: item.actualizada_en,
    }));
  } catch (e) {
    console.warn('Error al consultar tareas en Supabase:', e);
    return null;
  }
}

/**
 * Guarda o actualiza una tarea semanal en Supabase.
 */
export async function saveRemoteTask(tarea: TareaSemanal): Promise<boolean> {
  if (!isSupabaseConfigured() || !supabase) return false;

  try {
    const { data: rpcRes, error: rpcErr } = await supabase.rpc('guardar_tarea', {
      p_grupo: tarea.grupo,
      p_semana: tarea.semana,
      p_titulo: tarea.titulo,
      p_descripcion: tarea.descripcion,
      p_fecha_entrega: tarea.fechaEntrega || '',
    });

    if (!rpcErr && rpcRes && rpcRes.ok) {
      return true;
    }

    const { error } = await supabase
      .from('tareas')
      .upsert({
        id: tarea.id || `${tarea.grupo}-${tarea.semana}`,
        grupo: tarea.grupo,
        semana: tarea.semana,
        titulo: tarea.titulo,
        descripcion: tarea.descripcion,
        fecha_entrega: tarea.fechaEntrega || null,
        actualizada_en: new Date().toISOString(),
      }, { onConflict: 'id' });

    return !error;
  } catch (e) {
    console.warn('Error al guardar tarea remota en Supabase:', e);
    return false;
  }
}

/**
 * Elimina una tarea semanal en Supabase.
 */
export async function deleteRemoteTask(grupo: string, semana: number): Promise<boolean> {
  if (!isSupabaseConfigured() || !supabase) return false;

  try {
    const { data: rpcRes, error: rpcErr } = await supabase.rpc('eliminar_tarea', {
      p_grupo: grupo,
      p_semana: semana,
    });

    if (!rpcErr && rpcRes && rpcRes.ok) {
      return true;
    }

    const targetId = `${grupo}-${semana}`;
    const { error } = await supabase
      .from('tareas')
      .delete()
      .or(`id.eq.${targetId},and(grupo.eq.${grupo},semana.eq.${semana})`);

    return !error;
  } catch (e) {
    console.warn('Error al eliminar tarea remota en Supabase:', e);
    return false;
  }
}

