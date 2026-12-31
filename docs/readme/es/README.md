# Primeros pasos con Oh My Dev Company

[Todos los idiomas](../README.md) · [English](../../../README.md) · [한국어](../../../README.ko.md)

Oh My Dev Company (OMDC) es una aplicación para Windows x64 que te permite dirigir un equipo de desarrollo de IA. Explica tu objetivo al responsable técnico de IA, revisa el plan y decide cuándo iniciar la tarea. Podrás seguir el trabajo de cada miembro y consultar el informe de una revisión independiente.

**La interfaz solo está disponible en inglés y coreano.** Esta guía usa los nombres de los botones en inglés.

[![Lista de tareas y conversación del proyecto de ejemplo de gestión de pedidos en inglés](../../images/office-en-130.jpg)](../../tour-en.md#workspace)

[Ver más capturas de la interfaz en inglés (v1.3.0)](../../tour-en.md)

**Avance de la versión 1.4.0 (aún sin publicar)**

Varios agentes con el mismo rol pueden trabajar en paralelo. Puedes consultar el consumo de cada agente. Las pruebas de interacción en el navegador comparan el estado anterior y posterior a la acción. Si se desconoce el resultado de la integración continua, queda pendiente de revisión.

En **Check test environment** puedes consultar los requisitos locales. Para ejecutar la suite completa de Vitest, autoriza un solo paquete de confianza por commit de base. El script de prueba debe ser exactamente `vitest run`. No se admiten comandos de shell arbitrarios.

## Instalación y actualización en Windows

**Si vas a actualizar**, cierra OMDC. En `%LOCALAPPDATA%\Oh My Dev Company\ai-office-os-data`, haz una copia de seguridad de la base de datos, sus archivos asociados y las copias de trabajo que quieras conservar. Excluye la carpeta `codex-home`, que contiene credenciales.

1. Descarga el ZIP para Windows x64 y el archivo `.sha256` de la [última versión estable](https://github.com/YoungsikMoon/oh-my-dev-company/releases/latest). Comprueba que el hash SHA-256 del ZIP coincida con el valor publicado.
2. Extrae todo el contenido del ZIP en una carpeta local nueva. OMDC requiere Microsoft Edge WebView2. Windows puede mostrar una advertencia porque el ejecutable no tiene firma digital.
3. Abre `omdc.exe` y elige **English** la primera vez. En **Settings → Language · 한국어** puedes cambiar por separado el idioma de la interfaz y el de las respuestas de la IA.

## Prueba el proyecto de ejemplo

Selecciona **Open sample project** para explorar una tarea simulada en otra ventana sin iniciar sesión. Si ya tienes proyectos, ejecuta `.\omdc.exe --demo` desde la carpeta donde extrajiste el ZIP.

- Abre una tarea y entra en **Workflow** para ver cómo se reparten el trabajo los miembros del equipo y qué correcciones pide el agente encargado de la revisión.
- En **Final report** verás primero los cambios, los resultados de las pruebas y los riesgos pendientes. Una vez revisado el informe, puedes cerrar la tarea con **Mark complete**.

Los nombres del organigrama son alias de los agentes de IA. Puedes cambiar los alias y las funciones en **Team & roles**. El uso de estos nombres no implica que las personas mencionadas participen en el proyecto ni lo respalden.

## Trabaja en tu propio proyecto

1. Vuelve a la ventana principal. Instala una versión compatible de Codex desde Microsoft Store, selecciona **Sign in with ChatGPT** y completa el inicio de sesión en el navegador. Para modificar código también necesitas Git.
2. Selecciona una carpeta local con **Add project**. Activa **Enable director chat** para hablar con el responsable técnico de IA.
3. Explica el objetivo en **New task → Discuss**. Revisa el plan y el material que vas a compartir antes de pulsar **Start task**.

Las instrucciones y los materiales que autorices se envían a OpenAI y pueden consumir parte de la cuota de tu cuenta. Elimina los datos confidenciales antes de enviarlos. El equipo trabaja en una copia aislada de Git. Tanto la aplicación de cambios al repositorio original como el envío a GitHub requieren tu aprobación.

Si terminaste el trabajo en otra herramienta, regístralo para su revisión en [**New task → Record external work**](../../tour-en.md#external). OMDC distingue los resultados enviados de sus propias comprobaciones y guarda el informe sin ejecutar la IA ni modificar el código original.
