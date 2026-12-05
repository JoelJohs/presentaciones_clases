# Universal Agent Guidelines (AGENTS.md)

Este repositorio contiene una plataforma interactiva de presentaciones y clases para estudiantes, desarrollada con **Astro v6**, **MDX**, **Tailwind CSS v4**, **Alpine.js** y **astro-icon**.

## Estándar Mandatorio para la Creación de Clases y Lecciones

Cualquier agente que genere, modifique o revise clases en `src/content/lecciones/` DEBE cumplir con las siguientes reglas:

### 1. Convención de Archivos y Rutas
- Ruta estándar: `src/content/lecciones/[00-99]-[modulo]/[00-99]-[tema]/[00-99]-[clase]/index.mdx`
- Los prefijos numéricos (`01-`, `02-`) determinan el ordenamiento en la barra de navegación.
- Solo nombres en minúsculas, números y guiones medios. **Sin mayúsculas, espacios, tildes ni 'ñ'**.

### 2. Metadatos Obligatorios (Frontmatter)
```yaml
---
title: "Título de la Lección"
moduleTitle: "1 - Fundamentos y Mantenimiento de Equipos de Cómputo"
topicTitle: "Tema 1: Introducción a la Computación"
subtopicTitle: "Nombre del Subtema"
fecha: "DD-MM-YYYY"
description: "Descripción concisa y atractiva de los aprendizajes."
duration: 45
objectives:
  - "Verbo infinitivo + concepto"
  - "Verbo infinitivo + habilidad"
---
```

### 3. Modo Presentación (Diapositivas)
- `# Título Principal`: Únicamente una vez al inicio del documento.
- `##`: Cada encabezado de nivel 2 define una **diapositiva independiente**.
- `---`: Separador horizontal obligatorio entre cada sección `##`.
- Cada diapositiva debe contener una sola idea clara, analogía, demostración o reto práctico.
- `###` y `####`: Exclusivamente para subtítulos internos de la diapositiva en curso.

### 4. Tablas en HTML (Regla Estricta)
- **NUNCA** usar tablas Markdown de barras (`|---|`).
- **SIEMPRE** usar HTML estándar: `<table><thead><tr><th>...</th></tr></thead><tbody><tr><td>...</td></tr></tbody></table>`.

### 5. Tono Pedagógico y Voz
- Redactar en 2ª persona imperativo dirigido directamente al estudiante (**"Observa"**, **"Prueba"**, **"Crea"**, **"Compara"**, **"Comprueba"**).
- **Prohibido** incluir instrucciones para el docente ("explica al grupo", "muestra en pantalla", "agenda de la sesión").
- La lección debe ser autosuficiente para el autoestudio del alumno.

### 6. Iconos e Imágenes
- Importar componente de iconos: `import { Icon } from "astro-icon/components";`
- Iconos de `lucide:*` y `simple-icons:*` con clases Tailwind: `<Icon name="lucide:cpu" class="inline w-5 h-5 align-text-bottom text-sky-600" />`.
- Imágenes referenciadas con `@assets/images/...` o `/images/...`.

### 7. Criterios de Evaluación
- **Sin ponderación de asistencia:** La asistencia NO se califica ni tiene ponderación porcentual (0% de validez).
- La evaluación es 100% basada en desempeño técnico y entregables prácticos (proyectos, retos de código, tareas de investigación y exámenes).

## Flujo de Trabajo para Frontend / UI (Modern Web Guidance)
Antes de implementar o modificar cualquier componente de interfaz, HTML, CSS o JS del lado del cliente (modales, popovers, tablas, modo oscuro, animaciones, formularios, accesibilidad, rendimiento):
1. Consulta primero `modern-web-guidance`: ejecuta `npx -y modern-web-guidance@latest search "<query>"` (consulta corta en inglés de 2-5 palabras) y luego `npx -y modern-web-guidance@latest retrieve "<id>"`.
2. Aplica los patrones modernos y fallbacks indicados por la guía (adaptados a Astro, Tailwind CSS v4 y Alpine.js).
3. No lo ejecutes para redacción pura de lecciones en MDX, scripts de Supabase/backend, pruebas o cambios triviales de tooling.

## Skills del Proyecto
- `skills/crear-clase/SKILL.md`: Guía exhaustiva, checklist y plantilla para la creación de clases.
- `skills/stop-slop/SKILL.md`: Directrices para eliminar patrones y muletillas de IA en la redacción.
- `skills/modern-web-guidance/SKILL.md`: Flujo obligatorio de consulta de estándares web modernos (`googlechrome/modern-web-guidance`) antes de cambios de HTML/CSS/JS en cliente.

## Comandos del Proyecto
- `npm run dev`: Iniciar servidor de desarrollo en local.
- `npm test`: Ejecutar suite de pruebas con Vitest.
- `npm run check`: Validar tipos y sintaxis de Astro.

### Herramientas y plugins: nunca se instalan sin pedir

Ningún agente instala dependencias de tooling (plugins de su propio runtime, paquetes npm/pip fuera del stack del proyecto, extensiones) sin mostrarle a Joel qué es, para qué sirve, y esperar confirmación explícita — igual que con los comandos privilegiados. Esto incluye plugins del propio agente (ej. plugins de OpenCode/Antigravity), no solo dependencias del proyecto.

