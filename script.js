







import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
    getFirestore,
    collection,
    addDoc,
    getDocs,
    deleteDoc,
    doc,
    updateDoc
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const firebaseConfig = {
    apiKey: "AIzaSyCZIgfuXyL6_AZxPjbir7j7LIDxi3k5Xo",
    authDomain: "registropeluches.firebaseapp.com",
    projectId: "registropeluches",
    storageBucket: "registropeluches.firebasestorage.app",
    messagingSenderId: "1090804367320",
    appId: "1:1090804367320:web:15462d9a4dbb4c1f987cad",
    measurementId: "G-VZ537J3Q3E"
};

const app = initializeApp(firebaseConfig);
const db = getFirestore(app);

const CLOUDINARY_UPLOAD = "https://api.cloudinary.com/v1_1/vspx5rke/image/upload";
const CLOUDINARY_PRESET = "peluches";
const MINIMO_DEFECTO = 2;

const formulario = document.getElementById("formulario");
const formularioPanel = document.getElementById("formularioPanel");
const toggleFormulario = document.getElementById("toggleFormulario");
const flechaFormulario = document.getElementById("flechaFormulario");
const lista = document.getElementById("lista");
const buscar = document.getElementById("buscar");
const contador = document.getElementById("contador");
const limpiarBusqueda = document.getElementById("limpiarBusqueda");
const sinResultados = document.getElementById("sinResultados");
const foto = document.getElementById("foto");
const galeriaPrevia = document.getElementById("galeriaPrevia");
const btnGuardar = document.getElementById("btnGuardar");
const btnCancelar = document.getElementById("btnCancelar");

let peluches = [];
let editando = null;
let filtroActivo = "todos";
let ordenActivo = "reciente";
const seleccionados = new Set();
let detalleId = null;

let visorFotos = [];
let visorIndice = 0;

let scanner = null;
let scannerActivo = false;

// OCR para etiquetas que traen el código escrito como texto
// (por ejemplo: >ZDB-P4107) y no un código de barras.
let ocrWorker = null;
let ocrLoopActivo = false;
let ocrProcesando = false;
let ocrScriptCargando = null;

let movimientoId = null;
let movimientoTipo = "entrada";

const normalizar = (v = "") =>
    String(v)
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .trim();

function escaparHTML(valor = "") {
    return String(valor)
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;")
        .replaceAll("'", "&#039;");
}

function numeroSeguro(valor) {
    const numero = Number(valor);
    return Number.isFinite(numero) ? numero : 0;
}

function obtenerFotos(p) {
    const fotos = Array.isArray(p.fotos)
        ? p.fotos.filter(Boolean)
        : [];

    if (p.foto && !fotos.includes(p.foto)) {
        fotos.unshift(p.foto);
    }

    return [...new Set(fotos)];
}

function obtenerCantidadLocal(p) {
    // Registros antiguos: antes de separar local/bodega,
    // todas las unidades existentes pertenecían al LOCAL.
    const tieneUbicacionExplicita =
        p?.cantidadLocal !== undefined ||
        p?.cantidadBodega !== undefined ||
        p?.local !== undefined ||
        p?.bodega !== undefined ||
        p?.stockLocal !== undefined ||
        p?.stockBodega !== undefined;

    if (!tieneUbicacionExplicita) {
        return numeroSeguro(p?.cantidad);
    }

    return numeroSeguro(
        p?.cantidadLocal ??
        p?.local ??
        p?.stockLocal
    );
}

function obtenerCantidadBodega(p) {
    // Los registros antiguos NO reciben stock de bodega inventado.
    return numeroSeguro(
        p?.cantidadBodega ??
        p?.bodega ??
        p?.stockBodega
    );
}

function obtenerCantidad(p) {
    return obtenerCantidadLocal(p) + obtenerCantidadBodega(p);
}

function obtenerMinimo(p) {
    if (p.minimo === undefined || p.minimo === null || p.minimo === "") {
        return MINIMO_DEFECTO;
    }

    return Math.max(0, numeroSeguro(p.minimo));
}

function estadoPeluche(p) {
    const cantidad = obtenerCantidad(p);

    if (cantidad <= 0) return "Agotado";
    if (cantidad <= obtenerMinimo(p)) return "Poco inventario";

    return "Disponible";
}

function clasificarTamano(tamano = "") {
    const t = normalizar(tamano);
    const numeros = t.match(/\d+(?:[.,]\d+)?/g)?.map(n => Number(n.replace(",", "."))) || [];

    if (
        t.includes("grande") ||
        numeros.some(n => n >= 50)
    ) {
        return "grande";
    }

    if (
        t.includes("mediano") ||
        t.includes("mediana") ||
        numeros.some(n => n >= 25 && n < 50)
    ) {
        return "mediano";
    }

    if (
        t.includes("pequeno") ||
        t.includes("pequena") ||
        numeros.some(n => n < 25)
    ) {
        return "pequeno";
    }

    return "";
}

function actualizarResumen() {
    const unidades = peluches.reduce(
        (suma, p) => suma + obtenerCantidad(p),
        0
    );

    const refs = {
        totalPeluche: peluches.length,
        totalUnidades: unidades,
        totalDisponibles: peluches.filter(
            p => obtenerCantidad(p) > 0
        ).length,
        totalBajo: peluches.filter(
            p => estadoPeluche(p) === "Poco inventario"
        ).length,
        totalAgotados: peluches.filter(
            p => estadoPeluche(p) === "Agotado"
        ).length
    };

    Object.entries(refs).forEach(([id, value]) => {
        const elemento = document.getElementById(id);
        if (elemento) elemento.textContent = value;
    });
}

function coincideFiltro(p) {
    if (filtroActivo === "todos") return true;

    if (filtroActivo === "local") {
        return obtenerCantidadLocal(p) > 0;
    }

    if (filtroActivo === "bodega") {
        return obtenerCantidadBodega(p) > 0;
    }

    if (filtroActivo === "disponible") {
        return obtenerCantidad(p) > 0;
    }

    if (filtroActivo === "bajo") {
        return estadoPeluche(p) === "Poco inventario";
    }

    if (filtroActivo === "agotado") {
        return estadoPeluche(p) === "Agotado";
    }

    return clasificarTamano(p.tamano) === filtroActivo;
}

function coincideBusqueda(p, texto) {
    if (!texto) return true;

    const campos = [
        p.codigo,
        p.nombre,
        p.precio,
        p.etiqueta,
        p.tamano,
        p.observaciones,
        obtenerCantidadLocal(p),
        obtenerCantidadBodega(p),
        obtenerCantidad(p),
        p.fechaIngreso
    ];

    return normalizar(campos.join(" ")).includes(normalizar(texto));
}

function obtenerFiltrados() {
    const resultado = peluches.filter(
        p => coincideFiltro(p) && coincideBusqueda(p, buscar?.value || "")
    );

    const numero = valor => numeroSeguro(valor);
    resultado.sort((a, b) => {
        if (ordenActivo === "nombre") return normalizar(a.nombre).localeCompare(normalizar(b.nombre), "es");
        if (ordenActivo === "nombre-desc") return normalizar(b.nombre).localeCompare(normalizar(a.nombre), "es");
        if (ordenActivo === "precio") return numero(a.precio) - numero(b.precio);
        if (ordenActivo === "precio-desc") return numero(b.precio) - numero(a.precio);
        if (ordenActivo === "cantidad") return obtenerCantidad(b) - obtenerCantidad(a);
        if (ordenActivo === "cantidad-asc") return obtenerCantidad(a) - obtenerCantidad(b);
        if (ordenActivo === "agotados") return Number(estadoPeluche(b) === "Agotado") - Number(estadoPeluche(a) === "Agotado");
        if (ordenActivo === "bajo") return Number(estadoPeluche(b) === "Poco inventario") - Number(estadoPeluche(a) === "Poco inventario");
        return (String(b.fechaIngreso || "").localeCompare(String(a.fechaIngreso || ""))) || (peluches.indexOf(a) - peluches.indexOf(b));
    });

    return resultado;
}

function actualizarInterfazBusqueda() {
    const texto = (buscar?.value || "").trim();
    limpiarBusqueda?.classList.toggle("visible", Boolean(texto));

    const resultado = obtenerFiltrados();

    if (contador) {
        contador.textContent =
            texto || filtroActivo !== "todos"
                ? `${resultado.length} producto${resultado.length === 1 ? "" : "s"} encontrado${resultado.length === 1 ? "" : "s"}`
                : `Productos registrados: ${peluches.length}`;
    }

    const nombres = {
        todos: "Mostrando todos",
        grande: "Filtro: grandes",
        mediano: "Filtro: medianos",
        pequeno: "Filtro: pequeños",
        disponible: "Filtro: disponibles",
        bajo: "Filtro: poco inventario",
        agotado: "Filtro: agotados",
        local: "Filtro: con stock local",
        bodega: "Filtro: con stock bodega"
    };

    const filtroActual = document.getElementById("filtroActual");

    if (filtroActual) {
        filtroActual.textContent = texto
            ? `Buscando: “${texto}”`
            : nombres[filtroActivo];
    }

    mostrarPeluches(resultado);
}


function actualizarSeleccionUI() {
    const toolbar = document.getElementById("seleccionToolbar");
    const count = document.getElementById("seleccionCount");
    if (count) count.textContent = seleccionados.size;
    if (toolbar) toolbar.hidden = seleccionados.size === 0;

    document.querySelectorAll(".tarjeta[data-id]").forEach(tarjeta => {
        tarjeta.classList.toggle("seleccionada", seleccionados.has(tarjeta.dataset.id));
        const check = tarjeta.querySelector(".seleccion-check");
        if (check) check.checked = seleccionados.has(tarjeta.dataset.id);
    });
}

function alternarSeleccion(id, evento) {
    evento?.stopPropagation();
    if (seleccionados.has(id)) seleccionados.delete(id);
    else seleccionados.add(id);
    actualizarSeleccionUI();
}

function seleccionarVisibles() {
    obtenerFiltrados().forEach(p => seleccionados.add(p.id));
    actualizarSeleccionUI();
}

function quitarSeleccion() {
    seleccionados.clear();
    actualizarSeleccionUI();
}

function obtenerPeluchesParaImprimir() {
    if (seleccionados.size) {
        return peluches.filter(p => seleccionados.has(p.id));
    }
    const visibles = obtenerFiltrados();
    if (visibles.length) return visibles;
    return peluches;
}

function generarSVGBarcode(valor) {
    if (!valor || typeof window.JsBarcode !== "function") return "";
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    document.body.appendChild(svg);
    try {
        window.JsBarcode(svg, valor, {
            format: "CODE128",
            displayValue: true,
            fontSize: 14,
            height: 48,
            margin: 4,
            width: 1.7
        });
        return svg.outerHTML;
    } finally {
        svg.remove();
    }
}

function imprimirEtiquetas() {
    const productos = obtenerPeluchesParaImprimir();
    if (!productos.length) {
        alert("No hay peluches para imprimir.");
        return;
    }

    const etiquetas = productos.map(p => {
        const codigoBarra = p.etiqueta || p.codigo || "";
        const svg = generarSVGBarcode(codigoBarra);
        return `<div class="etiqueta-imprimir">
            <div class="etiqueta-nombre">${escaparHTML(p.nombre || "Peluche")}</div>
            <div class="etiqueta-codigo">${escaparHTML(codigoBarra)}</div>
            ${svg || `<div class="sin-barcode">${escaparHTML(codigoBarra)}</div>`}
            <div class="etiqueta-interno">Código interno: ${escaparHTML(p.codigo || "—")} · Q${escaparHTML(p.precio ?? "0")}</div>
        </div>`;
    }).join("");

    const ventana = window.open("", "_blank", "width=900,height=700");
    if (!ventana) {
        alert("El navegador bloqueó la ventana de impresión. Permite las ventanas emergentes para esta página.");
        return;
    }

    ventana.document.write(`<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Etiquetas de peluches</title>
    <style>
    *{box-sizing:border-box}body{margin:0;padding:10mm;font-family:Arial,sans-serif}.hoja{display:grid;grid-template-columns:repeat(3,1fr);gap:6mm}.etiqueta-imprimir{height:38mm;border:1px dashed #777;border-radius:3mm;padding:3mm;text-align:center;break-inside:avoid;display:flex;flex-direction:column;justify-content:center}.etiqueta-nombre{font-size:12pt;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.etiqueta-codigo{font-size:9pt;margin-top:1mm;font-weight:700}.etiqueta-imprimir svg{width:100%;max-height:16mm}.etiqueta-interno{font-size:7pt;margin-top:1mm}.sin-barcode{font-size:15pt;font-weight:700;margin:4mm 0}@media print{body{padding:0}.hoja{gap:3mm}}
    </style></head><body><div class="hoja">${etiquetas}</div><script>window.onload=()=>setTimeout(()=>window.print(),300)<\/script></body></html>`);
    ventana.document.close();
}

function abrirDetalle(id) {
    const p = peluches.find(x => x.id === id);
    if (!p) return;
    detalleId = id;

    const fotos = obtenerFotos(p);
    const principal = fotos[0] || "";
    const local = obtenerCantidadLocal(p);
    const bodega = obtenerCantidadBodega(p);
    const total = obtenerCantidad(p);
    const estado = estadoPeluche(p);

    const titulo = document.getElementById("detalleTitulo");
    const subtitulo = document.getElementById("detalleSubtitulo");
    const contenido = document.getElementById("detalleContenido");
    if (titulo) titulo.textContent = p.nombre || "Peluche";
    if (subtitulo) subtitulo.textContent = `${p.etiqueta || "Sin etiqueta"} · ${p.codigo || "Sin código interno"}`;
    if (contenido) {
        contenido.innerHTML = `<div class="detalle-contenido">
            ${principal ? `<img class="detalle-imagen" src="${escaparHTML(principal)}" alt="${escaparHTML(p.nombre || "Peluche")}">` : `<div class="detalle-imagen sin-foto">🧸</div>`}
            <div>
                <div class="detalle-datos">
                    <div class="detalle-dato"><small>PRECIO</small><strong>Q${escaparHTML(p.precio ?? "0")}</strong></div>
                    <div class="detalle-dato"><small>ESTADO</small><strong>${escaparHTML(estado)}</strong></div>
                    <div class="detalle-dato"><small>🏪 LOCAL</small><strong>${local}</strong></div>
                    <div class="detalle-dato"><small>📦 BODEGA</small><strong>${bodega}</strong></div>
                    <div class="detalle-dato"><small>📊 TOTAL</small><strong>${total}</strong></div>
                    <div class="detalle-dato"><small>⚠️ MÍNIMO</small><strong>${obtenerMinimo(p)}</strong></div>
                </div>
                ${p.tamano ? `<p><strong>📏 Medida:</strong> ${escaparHTML(p.tamano)}</p>` : ""}
                ${p.observaciones ? `<p><strong>💬 Observaciones:</strong> ${escaparHTML(p.observaciones)}</p>` : ""}
                ${p.etiqueta ? `<div class="detalle-barcode-wrap"><svg id="detalleBarcode" class="detalle-barcode"></svg></div>` : ""}
            </div>
        </div>`;
        if (p.etiqueta && typeof window.JsBarcode === "function") {
            try { window.JsBarcode("#detalleBarcode", p.etiqueta, {format:"CODE128", displayValue:true, height:55, margin:4}); } catch(e) {}
        }
    }
    document.getElementById("detalleModal")?.classList.add("abierto");
}

function cerrarDetalle() {
    document.getElementById("detalleModal")?.classList.remove("abierto");
    detalleId = null;
}

function crearTarjeta(p) {
    const fotos = obtenerFotos(p);
    const principal = fotos[0] || "";

    const local = obtenerCantidadLocal(p);
    const bodega = obtenerCantidadBodega(p);
    const cantidad = local + bodega;

    const estado = estadoPeluche(p);
    const agotado = estado === "Agotado";
    const bajo = estado === "Poco inventario";

    const miniaturas =
        fotos.length > 1
            ? `<div class="miniaturas">
                ${fotos.map((url, i) => `
                    <img
                        src="${escaparHTML(url)}"
                        alt="Foto ${i + 1}"
                        class="${i === 0 ? "activa" : ""}"
                        loading="lazy"
                        onclick="cambiarFotoTarjeta(event,'${p.id}',${i})"
                    >
                `).join("")}
            </div>`
            : "";

    const imagen = principal
        ? `<img
            id="foto-${p.id}"
            src="${escaparHTML(principal)}"
            alt="${escaparHTML(p.nombre || "Peluche")}"
            loading="lazy"
            onclick="abrirVisorPorId('${p.id}',0)"
        >`
        : `<div class="sin-foto">🧸</div>`;

    const badgeClass = agotado ? "agotado" : (bajo ? "bajo" : "");

    return `
        <article class="tarjeta" data-id="${p.id}">
            <input class="seleccion-check" type="checkbox" aria-label="Seleccionar ${escaparHTML(p.nombre || "peluche")}" ${seleccionados.has(p.id) ? "checked" : ""} onclick="alternarSeleccion('${p.id}',event)">
            <div class="imagen-principal">
                ${imagen}
                <span class="badge-estado ${badgeClass}">${estado}</span>
                <span class="cantidad-badge">
                    📦 ${cantidad} ${cantidad === 1 ? "unidad" : "unidades"}
                </span>
            </div>

            ${miniaturas}

            <div class="info">
                <h3 class="nombre-clicable" onclick="abrirDetalle('${p.id}')">${escaparHTML(p.nombre || "Sin nombre")}</h3>

                <div class="etiquetas">
                    ${
                        p.etiqueta
                            ? `<span class="etiqueta-chip">🏷️ ${escaparHTML(p.etiqueta)}</span>`
                            : ""
                    }

                    ${
                        p.tamano
                            ? `<span class="etiqueta-chip">📏 ${escaparHTML(p.tamano)}</span>`
                            : ""
                    }
                </div>

                <div class="precio">
                    Q${escaparHTML(p.precio ?? "0")}
                </div>

                <div class="datos">
                    <div class="dato">
                        <small>CÓDIGO</small>
                        <strong>${escaparHTML(p.codigo || "—")}</strong>
                    </div>

                    <div class="dato ${bajo ? "alerta" : ""}">
                        <small>📊 TOTAL</small>
                        <strong>${cantidad}</strong>
                    </div>

                    <div class="dato">
                        <small>🏪 LOCAL</small>
                        <strong>${local}</strong>
                    </div>

                    <div class="dato">
                        <small>📦 BODEGA</small>
                        <strong>${bodega}</strong>
                    </div>

                    <div class="dato">
                        <small>⚠️ MÍNIMO</small>
                        <strong>${obtenerMinimo(p)}</strong>
                    </div>

                    <div class="dato">
                        <small>📏 MEDIDA</small>
                        <strong>${escaparHTML(p.tamano || "—")}</strong>
                    </div>

                    <div class="dato">
                        <small>📅 INGRESO</small>
                        <strong>${escaparHTML(p.fechaIngreso || "—")}</strong>
                    </div>

                    <div class="dato">
                        <small>📷 FOTOS</small>
                        <strong>${fotos.length}</strong>
                    </div>
                </div>

                ${
                    p.observaciones
                        ? `<p class="observaciones">💬 ${escaparHTML(p.observaciones)}</p>`
                        : ""
                }
            </div>

            <div class="botones">
                <button
                    class="btn-entrada"
                    type="button"
                    onclick="abrirMovimiento('${p.id}','entrada')"
                >
                    ➕ Entrada
                </button>

                <button
                    class="btn-salida"
                    type="button"
                    onclick="abrirMovimiento('${p.id}','salida')"
                >
                    ➖ Salida
                </button>

                <button
                    class="btn-editar"
                    type="button"
                    onclick="editarPeluche('${p.id}')"
                >
                    ✏️ Editar
                </button>

                <button
                    class="btn-eliminar"
                    type="button"
                    onclick="eliminarPeluche('${p.id}')"
                >
                    🗑️
                </button>
            </div>
        </article>
    `;
}

function mostrarPeluches(datos) {
    if (!lista) return;

    lista.innerHTML = datos.map(crearTarjeta).join("");

    if (sinResultados) {
        sinResultados.style.display = datos.length ? "none" : "block";
    }
    actualizarSeleccionUI();
}

async function cargarPeluches() {
    try {
        if (lista) {
            lista.innerHTML = `
                <div class="sin-resultados">
                    <div>⏳</div>
                    <p>Cargando inventario...</p>
                </div>
            `;
        }

        const consulta = await getDocs(
            collection(db, "peluches")
        );

        peluches = [];

        consulta.forEach(d => {
            peluches.push({
                id: d.id,
                ...d.data()
            });
        });

        actualizarResumen();
        actualizarInterfazBusqueda();

    } catch (error) {
        console.error("Error cargando inventario:", error);

        if (lista) {
            lista.innerHTML = `
                <div class="sin-resultados">
                    <div>⚠️</div>
                    <h3>No se pudo cargar el inventario</h3>
                    <p>Revisa tu conexión e inténtalo de nuevo.</p>
                </div>
            `;
        }
    }
}

async function comprimirImagen(
    archivo,
    maxSize = 1600,
    calidad = 0.80
) {
    if (
        archivo.type === "image/gif" ||
        archivo.type === "image/svg+xml"
    ) {
        return archivo;
    }

    return new Promise(resolve => {
        const imagen = new Image();
        const url = URL.createObjectURL(archivo);

        imagen.onload = () => {
            URL.revokeObjectURL(url);

            let ancho = imagen.naturalWidth;
            let alto = imagen.naturalHeight;

            if (ancho > maxSize || alto > maxSize) {
                const escala = Math.min(
                    maxSize / ancho,
                    maxSize / alto
                );

                ancho = Math.round(ancho * escala);
                alto = Math.round(alto * escala);
            }

            const canvas = document.createElement("canvas");
            canvas.width = ancho;
            canvas.height = alto;

            const ctx = canvas.getContext("2d");

            if (!ctx) {
                resolve(archivo);
                return;
            }

            ctx.drawImage(
                imagen,
                0,
                0,
                ancho,
                alto
            );

            canvas.toBlob(
                blob => {
                    if (!blob) {
                        resolve(archivo);
                        return;
                    }

                    resolve(
                        new File(
                            [blob],
                            archivo.name.replace(/\.[^/.]+$/, "") + ".webp",
                            {
                                type: "image/webp",
                                lastModified: Date.now()
                            }
                        )
                    );
                },
                "image/webp",
                calidad
            );
        };

        imagen.onerror = () => {
            URL.revokeObjectURL(url);
            resolve(archivo);
        };

        imagen.src = url;
    });
}

async function subirImagenCloudinary(archivo) {
    if (!archivo) return "";

    const optimizado = await comprimirImagen(archivo);

    const datos = new FormData();

    datos.append("file", optimizado);
    datos.append("upload_preset", CLOUDINARY_PRESET);

    const respuesta = await fetch(
        CLOUDINARY_UPLOAD,
        {
            method: "POST",
            body: datos
        }
    );

    if (!respuesta.ok) {
        throw new Error("No se pudo subir una imagen.");
    }

    const resultado = await respuesta.json();

    return resultado.secure_url || "";
}

if (foto) {
    foto.addEventListener("change", () => {
        if (!galeriaPrevia) return;

        galeriaPrevia.innerHTML = "";

        [...foto.files].forEach(file => {
            if (!file.type.startsWith("image/")) return;

            const url = URL.createObjectURL(file);
            const img = document.createElement("img");

            img.src = url;
            img.alt = "Vista previa";

            img.onload = () => {
                URL.revokeObjectURL(url);
            };

            galeriaPrevia.appendChild(img);
        });
    });
}


// ===== CÓDIGOS DE BARRAS SIN ETIQUETA =====
// Los códigos SIN-XXXX se guardan en el campo "etiqueta" (código de barras),
// nunca en "codigo" (costo de compra).
async function generarCodigoBarrasSinEtiqueta() {
    const usados = new Set(
        peluches
            .map(p => String(p.etiqueta || "").trim().toUpperCase())
            .filter(Boolean)
    );

    let numero = 1;

    // Códigos generados con cinco dígitos: SIN-00001, SIN-00002...
    while (usados.has(`SIN-${String(numero).padStart(5, "0")}`)) {
        numero++;
    }

    return `SIN-${String(numero).padStart(5, "0")}`;
}

async function asignarCodigoBarrasSinEtiqueta() {
    const campo = document.getElementById("etiqueta");
    if (!campo) return;

    const actual = campo.value.trim();
    if (actual) return;

    campo.value = await generarCodigoBarrasSinEtiqueta();
    campo.dataset.generado = "true";
}

function abrirFormulario() {
    if (!formulario) return;

    formulario.hidden = false;

    formularioPanel?.classList.remove("colapsado");

    toggleFormulario?.setAttribute(
        "aria-expanded",
        "true"
    );

    if (flechaFormulario) {
        flechaFormulario.textContent = "⌃";
    }

    formulario.scrollIntoView({
        behavior: "smooth",
        block: "start"
    });
}

function cerrarFormulario() {
    if (!formulario) return;

    formulario.hidden = true;

    formularioPanel?.classList.add("colapsado");

    toggleFormulario?.setAttribute(
        "aria-expanded",
        "false"
    );

    if (flechaFormulario) {
        flechaFormulario.textContent = "⌄";
    }
}

toggleFormulario?.addEventListener("click", () => {
    if (formulario.hidden) {
        abrirFormulario();
    } else {
        cerrarFormulario();
    }
});

document.getElementById("btnNuevo")?.addEventListener(
    "click",
    () => {
        cancelarEdicion();
        abrirFormulario();

        document.getElementById("codigo")?.focus();
    }
);

async function guardarFormulario(e) {
    e.preventDefault();

    const original =
        btnGuardar?.textContent || "💾 Guardar producto";

    if (btnGuardar) {
        btnGuardar.disabled = true;
        btnGuardar.textContent = "⏳ Guardando...";
    }

    try {
        const codigo =
            document.getElementById("codigo")?.value.trim() || "";

        const nombre =
            document.getElementById("nombre")?.value.trim() || "";

        const precio =
            document.getElementById("precio")?.value || "";

        const etiqueta =
            document.getElementById("etiqueta")?.value.trim() || "";

        const tamano =
            document.getElementById("medida")?.value.trim() || "";

        // CORRECCIÓN PRINCIPAL:
        // El HTML tiene cantidadLocal y cantidadBodega.
        const cantidadLocal = Math.max(
            0,
            numeroSeguro(
                document.getElementById("cantidadLocal")?.value
            )
        );

        const cantidadBodega = Math.max(
            0,
            numeroSeguro(
                document.getElementById("cantidadBodega")?.value
            )
        );

        const cantidad = cantidadLocal + cantidadBodega;

        const minimo = Math.max(
            0,
            numeroSeguro(
                document.getElementById("minimo")?.value
            )
        );

        const observaciones =
            document.getElementById("observaciones")?.value.trim() || "";

        const fechaIngreso =
            document.getElementById("fechaIngreso")?.value || "";

        if (!codigo || !nombre || !precio) {
            alert("Completa código / costo de compra, nombre y precio.");
            return;
        }

        // Si no existe etiqueta/código de barras, generar uno automáticamente
        // EN EL CAMPO etiqueta, sin tocar el campo codigo/costo.
        let etiquetaFinal = etiqueta;
        if (!etiquetaFinal) {
            etiquetaFinal = await generarCodigoBarrasSinEtiqueta();
            const campoEtiqueta = document.getElementById("etiqueta");
            if (campoEtiqueta) campoEtiqueta.value = etiquetaFinal;
        }

        let fotos = [];

        if (foto?.files?.length) {
            fotos = (
                await Promise.all(
                    [...foto.files].map(subirImagenCloudinary)
                )
            ).filter(Boolean);

        } else if (editando) {
            const existente = peluches.find(
                p => p.id === editando
            );

            fotos = existente
                ? obtenerFotos(existente)
                : [];
        }

        // El código interno / código del producto puede repetirse.
        // La etiqueta / código de barras es la que debe ser única.
        const existentePorEtiqueta = peluches.find(
            p =>
                normalizar(p.etiqueta) === normalizar(etiquetaFinal) &&
                p.id !== editando
        );

        if (existentePorEtiqueta) {
            alert(
                "Ese código de barras / etiqueta ya está registrado. Busca el producto existente o usa otro código."
            );
            return;
        }

        const productoExistente = editando
            ? peluches.find(p => p.id === editando)
            : null;

        const datos = {
            codigo,
            nombre,
            precio,
            etiqueta: etiquetaFinal,
            tamano,

            cantidad,
            cantidadLocal,
            cantidadBodega,

            minimo,
            observaciones,

            foto: fotos[0] || "",
            fotos,

            fechaIngreso,
            // Se conserva la fecha/hora original al editar; los nuevos
            // registros reciben una marca de tiempo para poder mostrar
            // correctamente los últimos peluches subidos.
            fechaRegistro: productoExistente?.fechaRegistro || new Date().toISOString(),
            ingresoId: productoExistente?.ingresoId || `individual-${Date.now()}-${Math.random().toString(36).slice(2,8)}`,
            tipoIngreso: productoExistente?.tipoIngreso || "individual",
            historialPrecios: productoExistente?.historialPrecios || [{ precio: Number(precio), fecha: new Date().toISOString() }],

            estado:
                cantidad <= 0
                    ? "Agotado"
                    : (
                        cantidad <= minimo
                            ? "Poco inventario"
                            : "Disponible"
                    )
        };

        if (editando) {
            const historialPrecios = Array.isArray(productoExistente?.historialPrecios)
                ? [...productoExistente.historialPrecios]
                : [{ precio: Number(productoExistente?.precio ?? precio), fecha: productoExistente?.fechaRegistro || new Date().toISOString() }];
            const precioAnterior = Number(productoExistente?.precio);
            const precioNuevo = Number(precio);
            if (Number.isFinite(precioNuevo) && precioNuevo !== precioAnterior) {
                historialPrecios.push({ precio: precioNuevo, fecha: new Date().toISOString() });
            }
            datos.historialPrecios = historialPrecios.slice(-30);
            await updateDoc(
                doc(db, "peluches", editando),
                datos
            );

            const indice = peluches.findIndex(
                p => p.id === editando
            );

            if (indice !== -1) {
                peluches[indice] = {
                    id: editando,
                    ...datos
                };
            }

        } else {
            const nuevo = await addDoc(
                collection(db, "peluches"),
                datos
            );

            peluches.unshift({
                id: nuevo.id,
                ...datos
            });
        }

        actualizarResumen();
        actualizarInterfazBusqueda();

        cancelarEdicion();
        cerrarFormulario();

        window.scrollTo({
            top: 0,
            behavior: "smooth"
        });

    } catch (error) {
        console.error("Error guardando producto:", error);

        alert(
            "No se pudo guardar el producto. Revisa tu conexión e inténtalo de nuevo."
        );

    } finally {
        if (btnGuardar) {
            btnGuardar.disabled = false;

            btnGuardar.textContent = editando
                ? original
                : "💾 Guardar producto";
        }
    }
}

formulario?.addEventListener(
    "submit",
    guardarFormulario
);

function editarPeluche(id) {
    const p = peluches.find(
        x => x.id === id
    );

    if (!p) {
        alert("No se encontró el producto.");
        return;
    }

    document.getElementById("codigo").value =
        p.codigo || "";

    document.getElementById("nombre").value =
        p.nombre || "";

    document.getElementById("precio").value =
        p.precio ?? "";

    document.getElementById("etiqueta").value =
        p.etiqueta || "";

    document.getElementById("medida").value =
        p.tamano || "";

    document.getElementById("cantidadLocal").value =
        obtenerCantidadLocal(p);

    document.getElementById("cantidadBodega").value =
        obtenerCantidadBodega(p);

    document.getElementById("minimo").value =
        obtenerMinimo(p);

    document.getElementById("observaciones").value =
        p.observaciones || "";

    document.getElementById("fechaIngreso").value =
        p.fechaIngreso || "";

    if (galeriaPrevia) {
        galeriaPrevia.innerHTML =
            obtenerFotos(p)
                .map(
                    url =>
                        `<img src="${escaparHTML(url)}" alt="Foto guardada">`
                )
                .join("");
    }

    editando = id;

    if (btnGuardar) {
        btnGuardar.textContent =
            "💾 Actualizar producto";
    }

    if (btnCancelar) {
        btnCancelar.style.display = "block";
    }

    abrirFormulario();
}

function cancelarEdicion() {
    formulario?.reset();

    if (galeriaPrevia) {
        galeriaPrevia.innerHTML = "";
    }

    editando = null;

    if (btnGuardar) {
        btnGuardar.textContent =
            "💾 Guardar producto";
    }

    if (btnCancelar) {
        btnCancelar.style.display = "none";
    }

    const minimo =
        document.getElementById("minimo");

    if (minimo) {
        minimo.value = MINIMO_DEFECTO;
    }

    const cantidadLocal =
        document.getElementById("cantidadLocal");

    if (cantidadLocal) {
        cantidadLocal.value = 0;
    }

    const cantidadBodega =
        document.getElementById("cantidadBodega");

    if (cantidadBodega) {
        cantidadBodega.value = 0;
    }
}

btnCancelar?.addEventListener(
    "click",
    () => {
        cancelarEdicion();
        cerrarFormulario();
    }
);


function descargarArchivo(nombre, contenido, tipo = "application/json") {
    const blob = new Blob([contenido], { type: tipo });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = nombre;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exportarRespaldo() {
    const respaldo = {
        version: 1,
        app: "Registro de Peluches de Kim",
        exportado: new Date().toISOString(),
        peluches: peluches.map(p => ({ ...p, id: undefined }))
    };
    const fecha = new Date().toISOString().slice(0,10);
    descargarArchivo(`respaldo_peluches_${fecha}.json`, JSON.stringify(respaldo, null, 2));
    alert("✅ Copia de seguridad descargada.");
}

async function importarRespaldo(archivo) {
    if (!archivo) return;
    try {
        const texto = await archivo.text();
        const respaldo = JSON.parse(texto);
        const registros = Array.isArray(respaldo) ? respaldo : respaldo.peluches;
        if (!Array.isArray(registros)) throw new Error("El archivo no contiene una lista válida de peluches.");

        const existentes = new Set(peluches.map(p => normalizar(p.etiqueta || "")).filter(Boolean));
        let agregados = 0;
        let omitidos = 0;

        for (const original of registros) {
            const datos = { ...original };
            delete datos.id;
            if (!datos.codigo || !datos.nombre) { omitidos++; continue; }
            if (!datos.etiqueta) {
                let n = 1;
                while (existentes.has(`sin-${String(n).padStart(5, "0")}`)) n++;
                datos.etiqueta = `SIN-${String(n).padStart(5, "0")}`;
            }
            const clave = normalizar(datos.etiqueta);
            if (existentes.has(clave)) { omitidos++; continue; }
            datos.cantidadLocal = Math.max(0, numeroSeguro(datos.cantidadLocal));
            datos.cantidadBodega = Math.max(0, numeroSeguro(datos.cantidadBodega));
            datos.cantidad = datos.cantidadLocal + datos.cantidadBodega;
            datos.minimo = Math.max(0, numeroSeguro(datos.minimo ?? MINIMO_DEFECTO));
            datos.estado = estadoPeluche(datos);
            await addDoc(collection(db, "peluches"), datos);
            existentes.add(clave);
            agregados++;
        }

        alert(`Importación terminada.\n\n✅ Agregados: ${agregados}\n⏭️ Omitidos por duplicado o datos incompletos: ${omitidos}`);
        await cargarPeluches();
    } catch (error) {
        console.error("Error importando respaldo:", error);
        alert(`No se pudo importar el respaldo.\n\n${error.message || "Archivo no válido."}`);
    }
}

async function eliminarPeluche(id) {
    if (
        !confirm(
            "¿Deseas eliminar este producto? Esta acción no se puede deshacer."
        )
    ) {
        return;
    }

    try {
        await deleteDoc(
            doc(db, "peluches", id)
        );

        peluches = peluches.filter(
            p => p.id !== id
        );

        actualizarResumen();
        actualizarInterfazBusqueda();

    } catch (error) {
        console.error(
            "Error eliminando producto:",
            error
        );

        alert(
            "No se pudo eliminar el producto."
        );
    }
}

function actualizarResumenMovimiento(p) {
    const local =
        obtenerCantidadLocal(p);

    const bodega =
        obtenerCantidadBodega(p);

    const total =
        local + bodega;

    const movimientoLocal =
        document.getElementById("movimientoLocal");

    const movimientoBodega =
        document.getElementById("movimientoBodega");

    const movimientoTotal =
        document.getElementById("movimientoTotal");

    // Compatibilidad con el HTML actual.
    const movimientoActual =
        document.getElementById("movimientoActual");

    if (movimientoLocal) {
        movimientoLocal.textContent = local;
    }

    if (movimientoBodega) {
        movimientoBodega.textContent = bodega;
    }

    if (movimientoTotal) {
        movimientoTotal.textContent = total;
    }

    if (movimientoActual) {
        movimientoActual.textContent = total;
    }
}

async function actualizarCantidad(
    id,
    tipo,
    destino,
    cantidadMovimiento,
    motivo = ""
) {
    const p = peluches.find(
        x => x.id === id
    );

    if (!p) {
        throw new Error(
            "Producto no encontrado."
        );
    }

    const cantidad = Math.max(
        0,
        Math.floor(numeroSeguro(cantidadMovimiento))
    );

    if (!cantidad) {
        throw new Error(
            "La cantidad debe ser mayor que 0."
        );
    }

    let local =
        obtenerCantidadLocal(p);

    let bodega =
        obtenerCantidadBodega(p);

    const antesLocal = local;
    const antesBodega = bodega;

    if (tipo === "entrada") {
        if (destino === "local") {
            local += cantidad;
        } else {
            bodega += cantidad;
        }
    } else {
        if (destino === "local") {
            if (cantidad > local) {
                throw new Error(
                    `No puedes sacar ${cantidad} del local. Solo hay ${local}.`
                );
            }

            local -= cantidad;

        } else {
            if (cantidad > bodega) {
                throw new Error(
                    `No puedes sacar ${cantidad} de bodega. Solo hay ${bodega}.`
                );
            }

            bodega -= cantidad;
        }
    }

    const total = local + bodega;

    const movimiento = {
        tipo,
        destino,
        cantidad,
        motivo: tipo === "salida" ? (motivo || "Otro motivo") : "",
        antesLocal,
        antesBodega,
        despuesLocal: local,
        despuesBodega: bodega,
        antesTotal: antesLocal + antesBodega,
        despuesTotal: total,
        fecha: new Date().toISOString()
    };

    const historial = Array.isArray(p.movimientos)
        ? [...p.movimientos, movimiento]
        : [movimiento];

    const datosActualizar = {
        cantidad: total,
        cantidadLocal: local,
        cantidadBodega: bodega,

        estado:
            total <= 0
                ? "Agotado"
                : (
                    total <= obtenerMinimo(p)
                        ? "Poco inventario"
                        : "Disponible"
                ),

        ultimoMovimiento: movimiento,

        movimientos:
            historial.slice(-50)
    };

    await updateDoc(
        doc(db, "peluches", id),
        datosActualizar
    );

    p.cantidad = total;
    p.cantidadLocal = local;
    p.cantidadBodega = bodega;
    p.estado = datosActualizar.estado;
    p.ultimoMovimiento =
        movimiento;
    p.movimientos =
        datosActualizar.movimientos;

    actualizarResumen();
    actualizarInterfazBusqueda();
}

function abrirMovimiento(id, tipo) {
    const p = peluches.find(
        x => x.id === id
    );

    if (!p) return;

    movimientoId = id;
    movimientoTipo = tipo;

    const titulo =
        document.getElementById(
            "movimientoTitulo"
        );

    const producto =
        document.getElementById(
            "movimientoProducto"
        );

    const cantidad =
        document.getElementById(
            "movimientoCantidad"
        );

    const destino =
        document.getElementById(
            "movimientoDestino"
        );

    if (titulo) {
        titulo.textContent =
            tipo === "entrada"
                ? "➕ Registrar entrada"
                : "➖ Registrar salida";
    }

    if (producto) {
        producto.textContent =
            p.nombre || "Producto";
    }

    actualizarResumenMovimiento(p);

    if (cantidad) {
        cantidad.value = 1;
    }

    if (destino) {
        destino.value =
            tipo === "entrada"
                ? "local"
                : "local";
    }

    const destinoLabel =
        document.getElementById(
            "movimientoDestinoLabel"
        );

    if (destinoLabel) {
        destinoLabel.firstChild.textContent =
            tipo === "entrada"
                ? "Destino "
                : "Origen ";
    }

    const motivoLabel = document.getElementById("movimientoMotivoLabel");
    if (motivoLabel) motivoLabel.hidden = tipo !== "salida";

    const modal =
        document.getElementById(
            "movimientoModal"
        );

    modal?.classList.add("abierto");

    setTimeout(
        () =>
            document
                .getElementById("movimientoCantidad")
                ?.focus(),
        100
    );
}

function cerrarMovimiento() {
    document
        .getElementById("movimientoModal")
        ?.classList.remove("abierto");

    movimientoId = null;
}

document
    .getElementById("cerrarMovimiento")
    ?.addEventListener(
        "click",
        cerrarMovimiento
    );

document
    .getElementById("btnCancelarMovimiento")
    ?.addEventListener(
        "click",
        cerrarMovimiento
    );

document
    .getElementById("btnConfirmarMovimiento")
    ?.addEventListener(
        "click",
        async () => {
            if (!movimientoId) return;

            const p = peluches.find(
                x => x.id === movimientoId
            );

            if (!p) return;

            const cantidad =
                Number(
                    document.getElementById(
                        "movimientoCantidad"
                    )?.value
                );

            const destino =
                document.getElementById(
                    "movimientoDestino"
                )?.value || "local";

            if (
                !Number.isInteger(cantidad) ||
                cantidad <= 0
            ) {
                alert(
                    "Ingresa una cantidad entera mayor que 0."
                );
                return;
            }

            const boton =
                document.getElementById(
                    "btnConfirmarMovimiento"
                );

            if (boton) {
                boton.disabled = true;
                boton.textContent =
                    "Guardando...";
            }

            try {
                const motivo = document.getElementById("movimientoMotivo")?.value || "";
                await actualizarCantidad(
                    movimientoId,
                    movimientoTipo,
                    destino,
                    cantidad,
                    motivo
                );

                cerrarMovimiento();

            } catch (error) {
                console.error(
                    "Error registrando movimiento:",
                    error
                );

                alert(
                    error.message ||
                    "No se pudo registrar el movimiento. Revisa tu conexión."
                );

            } finally {
                if (boton) {
                    boton.disabled = false;
                    boton.textContent =
                        "Confirmar";
                }
            }
        }
    );

document
    .getElementById("movimientoModal")
    ?.addEventListener(
        "click",
        e => {
            if (
                e.target.id ===
                "movimientoModal"
            ) {
                cerrarMovimiento();
            }
        }
    );

async function cargarTesseract() {
    if (window.Tesseract) return window.Tesseract;

    if (ocrScriptCargando) {
        return ocrScriptCargando;
    }

    ocrScriptCargando = new Promise((resolve, reject) => {
        const existente = document.querySelector(
            'script[data-tesseract="registro-peluches"]'
        );

        if (existente) {
            existente.addEventListener("load", () => resolve(window.Tesseract), { once: true });
            existente.addEventListener("error", reject, { once: true });
            return;
        }

        const script = document.createElement("script");
        script.src = "https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js";
        script.async = true;
        script.dataset.tesseract = "registro-peluches";
        script.onload = () => resolve(window.Tesseract);
        script.onerror = () => reject(new Error("No se pudo cargar el lector OCR."));
        document.head.appendChild(script);
    });

    try {
        return await ocrScriptCargando;
    } finally {
        ocrScriptCargando = null;
    }
}

function normalizarCodigoOCR(valor = "") {
    return String(valor)
        .toUpperCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[\r\n]+/g, " ")
        .replace(/[|]/g, "I")
        .replace(/[—–−]/g, "-")
        .replace(/\s+/g, " ")
        .trim();
}

function equivalenciaCodigo(valor = "") {
    return normalizarCodigoOCR(valor)
        .replace(/^\s*[>›»]+\s*/, "")
        .replace(/\s+/g, "")
        .replace(/[._/\\]+/g, "-");
}

function buscarProductoPorCodigo(valor = "") {
    const normal = equivalenciaCodigo(valor);
    if (!normal) return null;

    return peluches.find(p => {
        const codigo = equivalenciaCodigo(p.codigo || "");
        const etiqueta = equivalenciaCodigo(p.etiqueta || "");
        return codigo === normal || etiqueta === normal;
    }) || null;
}

function extraerCodigoDesdeOCR(texto = "") {
    const textoLimpio = normalizarCodigoOCR(texto);

    // Primero intentamos encontrar el formato típico de estas etiquetas:
    // >ZDB-P4107, ZDB-P4107, XY-25013, etc.
    const candidatos = textoLimpio
        .split(/\s+/)
        .map(x => x.replace(/[^A-Z0-9>_-]/g, ""))
        .filter(Boolean);

    const combinados = [];
    for (const candidato of candidatos) {
        combinados.push(candidato);
    }

    const porLinea = textoLimpio
        .split(/\n+/)
        .map(x => x.replace(/[^A-Z0-9>_-]/g, "").trim())
        .filter(Boolean);

    combinados.push(...porLinea);

    for (const candidato of combinados) {
        const limpio = candidato.replace(/_+/g, "-");
        if (
            /^>?[A-Z0-9]{2,}[A-Z0-9_-]*-[A-Z0-9_-]{2,}$/.test(limpio) &&
            /[A-Z]/.test(limpio) &&
            /[0-9]/.test(limpio)
        ) {
            return limpio;
        }
    }

    // Si OCR separó el código en dos partes, probamos a unir tokens.
    for (let i = 0; i < candidatos.length - 1; i++) {
        const unido = `${candidatos[i]}-${candidatos[i + 1]}`;
        if (
            /^>?[A-Z0-9]{2,}[A-Z0-9_-]*-[A-Z0-9_-]{2,}$/.test(unido) &&
            /[A-Z]/.test(unido) &&
            /[0-9]/.test(unido)
        ) {
            return unido;
        }
    }

    return "";
}

async function iniciarOCR() {
    if (ocrLoopActivo || !scannerActivo) return;

    const estado = document.getElementById("scannerEstado");
    ocrLoopActivo = true;

    try {
        if (estado) {
            estado.textContent =
                "Lector activo. Apunta al código impreso; también intento leer códigos de barras.";
        }

        const T = await cargarTesseract();
        if (!T || !scannerActivo) return;

        ocrWorker = await T.createWorker("eng");

        const video = document.querySelector("#reader video");
        if (!video) {
            if (estado) {
                estado.textContent =
                    "No encontré la cámara. Mantén visible el recuadro y vuelve a intentarlo.";
            }
            return;
        }

        const canvas = document.createElement("canvas");
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        if (!ctx) return;

        while (ocrLoopActivo && scannerActivo) {
            if (!video.videoWidth || !video.videoHeight || ocrProcesando) {
                await new Promise(r => setTimeout(r, 300));
                continue;
            }

            ocrProcesando = true;

            try {
                const escala = Math.min(
                    1,
                    1100 / video.videoWidth
                );

                canvas.width = Math.max(640, Math.round(video.videoWidth * escala));
                canvas.height = Math.max(480, Math.round(video.videoHeight * escala));

                ctx.drawImage(
                    video,
                    0,
                    0,
                    canvas.width,
                    canvas.height
                );

                // Aumentamos contraste para ayudar a leer letras negras sobre blanco.
                const imagen = ctx.getImageData(0, 0, canvas.width, canvas.height);
                const pixeles = imagen.data;

                for (let i = 0; i < pixeles.length; i += 4) {
                    const gris = Math.round(
                        pixeles[i] * 0.299 +
                        pixeles[i + 1] * 0.587 +
                        pixeles[i + 2] * 0.114
                    );
                    const contraste = gris < 165 ? 0 : 255;
                    pixeles[i] = contraste;
                    pixeles[i + 1] = contraste;
                    pixeles[i + 2] = contraste;
                }

                ctx.putImageData(imagen, 0, 0);

                const resultado = await ocrWorker.recognize(canvas);
                const texto = resultado?.data?.text || "";
                const codigo = extraerCodigoDesdeOCR(texto);

                if (codigo) {
                    const encontrado = buscarProductoPorCodigo(codigo);

                    if (encontrado) {
                        if (estado) {
                            estado.textContent = `Código detectado: ${codigo}`;
                        }

                        ocrLoopActivo = false;
                        procesarCodigoEscaneado(codigo);
                        break;
                    }

                    // Aunque todavía no exista, lo mandamos al flujo normal
                    // para poder registrarlo como producto nuevo.
                    if (equivalenciaCodigo(codigo).length >= 5) {
                        if (estado) {
                            estado.textContent = `Código detectado: ${codigo}. Confirmando...`;
                        }

                        ocrLoopActivo = false;
                        procesarCodigoEscaneado(codigo);
                        break;
                    }
                }
            } catch (error) {
                console.warn("OCR: no se pudo leer este intento", error);
            } finally {
                ocrProcesando = false;
            }

            await new Promise(r => setTimeout(r, 900));
        }
    } catch (error) {
        console.error("Error iniciando OCR:", error);
        if (estado && scannerActivo) {
            estado.textContent =
                "No se pudo activar la lectura de texto. Puedes escribir el código abajo.";
        }
    } finally {
        ocrLoopActivo = false;
        ocrProcesando = false;
    }
}

let scannerDestinoIngresoFila = null;

async function abrirScannerParaIngresoFila(fila) {
    if (!fila || !fila.isConnected) return;
    scannerDestinoIngresoFila = fila;
    const estado = document.getElementById("scannerEstado");
    if (estado) estado.textContent = "Preparando cámara para llenar el código de barras de esta fila...";
    await abrirScanner();
}

async function abrirScanner() {
    const modal = document.getElementById("scannerModal");
    const estado = document.getElementById("scannerEstado");

    modal?.classList.add("abierto");

    if (estado) {
        estado.textContent =
            "Preparando cámara y lector...";
    }

    try {
        if (typeof Html5Qrcode === "undefined") {
            if (estado) {
                estado.textContent =
                    "No se pudo cargar el lector de cámara. También puedes escribir el código abajo.";
            }
            return;
        }

        if (scannerActivo) return;

        scanner = new Html5Qrcode("reader");
        scannerActivo = true;

        const formatos = [];
        if (typeof Html5QrcodeSupportedFormats !== "undefined") {
            ["CODE_128","CODE_39","EAN_13","EAN_8","UPC_A","UPC_E","ITF","CODABAR","QR_CODE"]
                .forEach(nombre => {
                    if (Html5QrcodeSupportedFormats[nombre] !== undefined) {
                        formatos.push(Html5QrcodeSupportedFormats[nombre]);
                    }
                });
        }

        await scanner.start(
            { facingMode: camaraFacingMode },
            {
                fps: 12,
                aspectRatio: 1.777778,
                ...(formatos.length ? { formatsToSupport: formatos } : {}),
                qrbox: (ancho, alto) => ({
                    width: Math.max(160, Math.min(ancho - 24, 420)),
                    height: Math.max(90, Math.min(alto - 24, 180))
                }),
                videoConstraints: {
                    facingMode: camaraFacingMode,
                    width: { ideal: 1280 },
                    height: { ideal: 720 }
                }
            },
            codigo => procesarCodigoEscaneado(codigo),
            () => {}
        );

        // Html5Qrcode inserta el video dinámicamente; fijamos sus dimensiones
        // desde JS para que la vista previa no quede colapsada por estilos externos.
        const reader = document.getElementById("reader");
        if (reader) {
            reader.style.width = "100%";
            reader.style.minHeight = "220px";
            reader.style.overflow = "hidden";
            const video = reader.querySelector("video");
            if (video) {
                video.style.display = "block";
                video.style.width = "100%";
                video.style.maxWidth = "100%";
                video.style.height = "auto";
                video.style.maxHeight = "360px";
                video.style.objectFit = "cover";
                video.setAttribute("playsinline", "true");
            }
        }
        if (estado) {
            estado.textContent =
                "Cámara activa. Apunta al código. También leeré códigos impresos como >ZDB-P4107.";
        }

        // La etiqueta de la foto es texto, no un código de barras.
        // Por eso iniciamos OCR además del lector tradicional.
        iniciarOCR();

    } catch (error) {
        console.error("Error abriendo cámara:", error);

        if (estado) {
            estado.textContent =
                "No se pudo abrir la cámara. Revisa el permiso del navegador o escribe el código.";
        }

        ocrLoopActivo = false;
        scannerActivo = false;
        scanner = null;
    }
}

async function cerrarScanner() {
    const modal = document.getElementById("scannerModal");

    ocrLoopActivo = false;
    ocrProcesando = false;

    if (ocrWorker) {
        try {
            await ocrWorker.terminate();
        } catch (e) {}
        ocrWorker = null;
    }

    if (scanner && scannerActivo) {
        try {
            await scanner.stop();
        } catch (e) {}

        try {
            await scanner.clear();
        } catch (e) {}
    }

    scanner = null;
    scannerActivo = false;
    scannerDestinoIngresoFila = null;

    modal?.classList.remove("abierto");

    const codigoManual = document.getElementById("codigoManual");
    if (codigoManual) {
        codigoManual.value = "";
    }
}

function procesarCodigoEscaneado(codigo) {
    const valor = String(codigo ?? "")
        .replace(/[\r\n]+/g, " ")
        .trim();

    if (!valor) return;

    // Si el lector fue abierto desde una fila de "Nuevo ingreso (varios)",
    // colocamos el código directamente en esa fila en lugar de buscar un producto.
    if (scannerDestinoIngresoFila) {
        const fila = scannerDestinoIngresoFila;
        const input = fila.querySelector(".fila-etiqueta");
        if (input) {
            input.value = valor;
            input.dispatchEvent(new Event("input", { bubbles: true }));
            input.focus();
        }
        scannerDestinoIngresoFila = null;
        cerrarScanner();
        actualizarEstadoBorrador("💾 Código escaneado y borrador guardado");
        programarGuardadoBorrador();
        return;
    }

    cerrarScanner();

    const encontrado = buscarProductoPorCodigo(valor);

    if (encontrado) {
        if (buscar) buscar.value = encontrado.etiqueta || encontrado.codigo || valor;
        filtroActivo = "todos";
        document.querySelectorAll(".filtro").forEach(boton => boton.classList.toggle("activo", boton.dataset.filtro === "todos"));
        actualizarInterfazBusqueda();
        setTimeout(() => abrirDetalle(encontrado.id), 80);
    } else {
        cancelarEdicion();
        abrirFormulario();

        // El escáner trabaja con la ETIQUETA / código de barras.
        // El código interno (#1N0FWB, etc.) se escribe aparte y puede repetirse.
        const etiquetaInput = document.getElementById("etiqueta");
        if (etiquetaInput) {
            etiquetaInput.value = valor;
        }

        document.getElementById("codigo")?.focus();

        alert(
            `Código ${valor} no registrado. Se colocó en Etiqueta / código de barras. Completa los demás datos para crear el producto.`
        );
    }
}

document
    .getElementById("btnEscanear")
    ?.addEventListener(
        "click",
        abrirScanner
    );

document
    .getElementById(
        "btnEscanearFormulario"
    )
    ?.addEventListener(
        "click",
        abrirScanner
    );

document
    .getElementById("cerrarScanner")
    ?.addEventListener(
        "click",
        cerrarScanner
    );

document
    .getElementById("btnCodigoManual")
    ?.addEventListener(
        "click",
        () =>
            procesarCodigoEscaneado(
                document.getElementById(
                    "codigoManual"
                )?.value
            )
    );

document
    .getElementById("codigoManual")
    ?.addEventListener(
        "keydown",
        e => {
            if (e.key === "Enter") {
                procesarCodigoEscaneado(
                    e.target.value
                );
            }
        }
    );

buscar?.addEventListener(
    "input",
    actualizarInterfazBusqueda
);

limpiarBusqueda?.addEventListener(
    "click",
    () => {
        if (buscar) {
            buscar.value = "";
            buscar.focus();
        }

        actualizarInterfazBusqueda();
    }
);

document
    .querySelectorAll(".filtro")
    .forEach(
        boton =>
            boton.addEventListener(
                "click",
                () => {
                    filtroActivo =
                        boton.dataset.filtro;

                    document
                        .querySelectorAll(
                            ".filtro"
                        )
                        .forEach(
                            b =>
                                b.classList.remove(
                                    "activo"
                                )
                        );

                    boton.classList.add(
                        "activo"
                    );

                    actualizarInterfazBusqueda();
                }
            )
    );

function cambiarFotoTarjeta(
    evento,
    id,
    indice
) {
    evento.stopPropagation();

    const p = peluches.find(
        x => x.id === id
    );

    if (!p) return;

    const fotos =
        obtenerFotos(p);

    const img =
        document.getElementById(
            `foto-${id}`
        );

    if (
        img &&
        fotos[indice]
    ) {
        img.src =
            fotos[indice];

        img.onclick = () =>
            abrirVisorPorId(
                id,
                indice
            );
    }

    img
        ?.closest(".tarjeta")
        ?.querySelectorAll(
            ".miniaturas img"
        )
        .forEach(
            (miniatura, i) =>
                miniatura.classList.toggle(
                    "activa",
                    i === indice
                )
        );
}

function abrirVisorPorId(
    id,
    indice = 0
) {
    const p =
        peluches.find(
            x => x.id === id
        );

    if (!p) return;

    visorFotos =
        obtenerFotos(p);

    if (!visorFotos.length) return;

    visorIndice = Math.max(
        0,
        Math.min(
            indice,
            visorFotos.length - 1
        )
    );

    actualizarVisor();

    document
        .getElementById(
            "visorImagen"
        )
        ?.classList.add(
            "abierto"
        );
}

function actualizarVisor() {
    const imagenGrande =
        document.getElementById(
            "imagenGrande"
        );

    const contadorImagenes =
        document.getElementById(
            "contadorImagenes"
        );

    if (imagenGrande) {
        imagenGrande.src =
            visorFotos[
                visorIndice
            ] || "";
    }

    if (contadorImagenes) {
        contadorImagenes.textContent =
            visorFotos.length > 1
                ? `${visorIndice + 1} / ${visorFotos.length}`
                : "";
    }
}

function cambiarVisor(
    direccion
) {
    if (
        visorFotos.length < 2
    ) {
        return;
    }

    visorIndice =
        (
            visorIndice +
            direccion +
            visorFotos.length
        ) %
        visorFotos.length;

    actualizarVisor();
}

function cerrarVisor() {
    document
        .getElementById(
            "visorImagen"
        )
        ?.classList.remove(
            "abierto"
        );
}

document
    .getElementById(
        "imagenAnterior"
    )
    ?.addEventListener(
        "click",
        e => {
            e.stopPropagation();
            cambiarVisor(-1);
        }
    );

document
    .getElementById(
        "imagenSiguiente"
    )
    ?.addEventListener(
        "click",
        e => {
            e.stopPropagation();
            cambiarVisor(1);
        }
    );

document
    .getElementById(
        "cerrarVisor"
    )
    ?.addEventListener(
        "click",
        cerrarVisor
    );

document
    .getElementById(
        "visorImagen"
    )
    ?.addEventListener(
        "click",
        e => {
            if (
                e.target.id ===
                "visorImagen"
            ) {
                cerrarVisor();
            }
        }
    );

document.addEventListener(
    "keydown",
    e => {
        if (e.key === "Escape") {
            cerrarVisor();
            cerrarScanner();
            cerrarMovimiento();
        }

        if (
            document
                .getElementById(
                    "visorImagen"
                )
                ?.classList.contains(
                    "abierto"
                )
        ) {
            if (
                e.key === "ArrowLeft"
            ) {
                cambiarVisor(-1);
            }

            if (
                e.key === "ArrowRight"
            ) {
                cambiarVisor(1);
            }
        }
    }
);


document.getElementById("ordenar")?.addEventListener("change", e => {
    ordenActivo = e.target.value;
    actualizarInterfazBusqueda();
});

document.getElementById("btnSeleccionarTodos")?.addEventListener("click", seleccionarVisibles);
document.getElementById("btnQuitarSeleccion")?.addEventListener("click", quitarSeleccion);
document.getElementById("btnImprimirSeleccion")?.addEventListener("click", imprimirEtiquetas);
document.getElementById("btnImprimir")?.addEventListener("click", imprimirEtiquetas);
document.getElementById("btnExportar")?.addEventListener("click", exportarRespaldo);
document.getElementById("btnImportar")?.addEventListener("click", () => document.getElementById("archivoImportar")?.click());
document.getElementById("archivoImportar")?.addEventListener("change", e => {
    const archivo = e.target.files?.[0];
    importarRespaldo(archivo);
    e.target.value = "";
});
document.getElementById("cerrarDetalle")?.addEventListener("click", cerrarDetalle);
document.getElementById("detalleModal")?.addEventListener("click", e => {
    if (e.target.id === "detalleModal") cerrarDetalle();
});
document.getElementById("detalleEntrada")?.addEventListener("click", () => {
    if (!detalleId) return;
    const id = detalleId;
    cerrarDetalle();
    abrirMovimiento(id, "entrada");
});
document.getElementById("detalleSalida")?.addEventListener("click", () => {
    if (!detalleId) return;
    const id = detalleId;
    cerrarDetalle();
    abrirMovimiento(id, "salida");
});
document.getElementById("detalleEditar")?.addEventListener("click", () => {
    if (!detalleId) return;
    const id = detalleId;
    cerrarDetalle();
    editarPeluche(id);
});


// ===== NUEVO INGRESO POR LOTE =====
const BORRADOR_INGRESO_KEY = "registroPeluches_borrador_ingreso_v1";
let borradorTimer = null;

function fechaHoyLocal() {
    const d = new Date();
    const offset = d.getTimezoneOffset();
    return new Date(d.getTime() - offset * 60000).toISOString().slice(0, 10);
}

function datosFilaIngreso(fila) {
    return {
        codigo: fila.querySelector(".fila-codigo")?.value.trim() || "",
        nombre: fila.querySelector(".fila-nombre")?.value.trim() || "",
        precio: fila.querySelector(".fila-precio")?.value || "",
        etiqueta: fila.querySelector(".fila-etiqueta")?.value.trim() || "",
        tamano: fila.querySelector(".fila-medida")?.value.trim() || "",
        cantidadLocal: Math.max(0, Math.floor(numeroSeguro(fila.querySelector(".fila-local")?.value))),
        cantidadBodega: Math.max(0, Math.floor(numeroSeguro(fila.querySelector(".fila-bodega")?.value))),
        minimo: Math.max(0, numeroSeguro(fila.querySelector(".fila-minimo")?.value || MINIMO_DEFECTO)),
        observaciones: fila.querySelector(".fila-observaciones")?.value.trim() || "",
        fotos: (() => { try { return JSON.parse(fila.dataset.fotos || "[]"); } catch(e) { return []; } })()
    };
}

function crearFilaIngreso(datos = {}) {
    const wrap = document.createElement("div");
    wrap.className = "ingreso-fila";
    wrap.innerHTML = `
        <input class="fila-codigo" placeholder="Código / costo" value="${escaparHTML(datos.codigo || "")}">
        <input class="fila-nombre" placeholder="Nombre del peluche" value="${escaparHTML(datos.nombre || "")}">
        <input class="fila-precio" type="number" min="0" step="0.01" placeholder="Precio" value="${escaparHTML(datos.precio ?? "")}">
        <div class="fila-barcode"><input class="fila-etiqueta" placeholder="Código de barras" value="${escaparHTML(datos.etiqueta || "")}"><button type="button" class="fila-escanear" title="Escanear código de barras">📷</button></div>
        <input class="fila-medida" placeholder="Medida" value="${escaparHTML(datos.tamano || "")}">
        <input class="fila-local" type="number" min="0" step="1" placeholder="Local" value="${escaparHTML(datos.cantidadLocal ?? 0)}">
        <input class="fila-bodega" type="number" min="0" step="1" placeholder="Bodega" value="${escaparHTML(datos.cantidadBodega ?? 0)}">
        <input class="fila-minimo" type="number" min="0" step="1" placeholder="Mín." value="${escaparHTML(datos.minimo ?? MINIMO_DEFECTO)}">
        <input class="fila-foto" type="file" accept="image/*" multiple title="Fotos de este peluche">
        <input class="fila-observaciones" placeholder="Observaciones" value="${escaparHTML(datos.observaciones || "")}">
        <button type="button" class="fila-eliminar" aria-label="Eliminar fila">×</button>`;
    if (Array.isArray(datos.fotos) && datos.fotos.length) wrap.dataset.fotos = JSON.stringify(datos.fotos);
    wrap.querySelector(".fila-escanear")?.addEventListener("click", () => abrirScannerParaIngresoFila(wrap));
    wrap.querySelector(".fila-eliminar").addEventListener("click", () => {
        const filas = document.querySelectorAll("#ingresoFilas .ingreso-fila");
        if (filas.length <= 1) {
            wrap.querySelectorAll("input").forEach(i => { if (i.type === "file") i.value = ""; else if (i.classList.contains("fila-local") || i.classList.contains("fila-bodega")) i.value = 0; else if (i.classList.contains("fila-minimo")) i.value = MINIMO_DEFECTO; else i.value = ""; });
        } else wrap.remove();
        programarGuardadoBorrador();
    });
    wrap.querySelectorAll("input:not(.fila-foto)").forEach(i => i.addEventListener("input", programarGuardadoBorrador));
    wrap.querySelector(".fila-foto")?.addEventListener("change", async (e) => {
        const archivos = e.target.files;
        if (!archivos?.length) return;
        const estado = document.getElementById("borradorEstado");
        if (estado) estado.textContent = "📸 Guardando fotos del borrador...";
        try {
            const fotos = (await Promise.all([...archivos].map(subirImagenCloudinary))).filter(Boolean);
            wrap.dataset.fotos = JSON.stringify(fotos);
            e.target.value = "";
            guardarBorradorIngreso();
            if (estado) estado.textContent = "💾 Borrador guardado automáticamente (incluye fotos)";
        } catch (error) {
            console.error("Error subiendo foto del borrador:", error);
            if (estado) estado.textContent = "⚠️ No se pudieron guardar las fotos todavía";
        }
    });
    return wrap;
}

function abrirNuevoIngreso() {
    const modal = document.getElementById("ingresoModal");
    const cont = document.getElementById("ingresoFilas");
    const fecha = document.getElementById("ingresoFecha");
    if (!modal || !cont || !fecha) return;
    const borrador = cargarBorradorIngreso();
    cont.innerHTML = "";
    fecha.value = borrador?.fecha || fechaHoyLocal();
    const filas = borrador?.filas?.length ? borrador.filas : [{}];
    filas.forEach(f => cont.appendChild(crearFilaIngreso(f)));
    modal.classList.add("abierto");
    actualizarEstadoBorrador(borrador ? "🔄 Borrador recuperado automáticamente" : "💾 Guardado automático activo");
}

function cerrarNuevoIngreso() {
    document.getElementById("ingresoModal")?.classList.remove("abierto");
}

function capturarBorradorIngreso() {
    const fecha = document.getElementById("ingresoFecha")?.value || fechaHoyLocal();
    const filas = [...document.querySelectorAll("#ingresoFilas .ingreso-fila")].map(datosFilaIngreso);
    return { version: 1, fecha, filas, guardado: new Date().toISOString() };
}

function guardarBorradorIngreso() {
    try {
        localStorage.setItem(BORRADOR_INGRESO_KEY, JSON.stringify(capturarBorradorIngreso()));
        actualizarEstadoBorrador("💾 Borrador guardado automáticamente · " + new Date().toLocaleTimeString([], {hour:"2-digit", minute:"2-digit"}));
    } catch (e) {
        console.warn("No se pudo guardar el borrador local:", e);
    }
}

function programarGuardadoBorrador() {
    clearTimeout(borradorTimer);
    borradorTimer = setTimeout(guardarBorradorIngreso, 250);
}

function cargarBorradorIngreso() {
    try {
        const raw = localStorage.getItem(BORRADOR_INGRESO_KEY);
        return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
}

function actualizarEstadoBorrador(texto) {
    const el = document.getElementById("borradorEstado");
    if (el) el.textContent = texto;
}

function borrarBorradorIngreso() {
    localStorage.removeItem(BORRADOR_INGRESO_KEY);
    actualizarEstadoBorrador("🗑️ Borrador eliminado");
}

async function guardarNuevoIngreso() {
    const filas = [...document.querySelectorAll("#ingresoFilas .ingreso-fila")];
    const fecha = document.getElementById("ingresoFecha")?.value || fechaHoyLocal();
    if (!filas.length) return;
    const datosFilas = filas.map(datosFilaIngreso);
    const incompletos = datosFilas.filter(x => !x.codigo || !x.nombre || !x.precio);
    if (incompletos.length) {
        alert(`Completa código, nombre y precio en todos los peluches.\n\nFilas incompletas: ${incompletos.length}`);
        return;
    }
    const btn = document.getElementById("btnGuardarIngreso");
    if (btn) { btn.disabled = true; btn.textContent = "⏳ Guardando ingreso..."; }
    try {
        const usadas = new Set(peluches.map(p => normalizar(p.etiqueta || "")).filter(Boolean));
        const nuevos = [];
        for (let i = 0; i < filas.length; i++) {
            const base = datosFilas[i];
            let etiquetaFinal = normalizar(base.etiqueta);
            if (!etiquetaFinal) {
                let n = 1;
                do { etiquetaFinal = `sin-${String(n).padStart(5, "0")}`; n++; } while (usadas.has(etiquetaFinal));
                base.etiqueta = etiquetaFinal.toUpperCase();
            }
            if (usadas.has(normalizar(base.etiqueta))) throw new Error(`El código de barras / etiqueta "${base.etiqueta}" está repetido en el ingreso o ya existe.`);
            const archivos = filas[i].querySelector(".fila-foto")?.files;
            let fotos = [];
            if (archivos?.length) {
                fotos = (await Promise.all([...archivos].map(subirImagenCloudinary))).filter(Boolean);
            } else {
                try { fotos = JSON.parse(filas[i].dataset.fotos || "[]"); } catch(e) { fotos = []; }
            }
            const cantidadLocal = base.cantidadLocal;
            const cantidadBodega = base.cantidadBodega;
            const cantidad = cantidadLocal + cantidadBodega;
            const loteId = window.__ingresoLoteId || (window.__ingresoLoteId = `lote-${Date.now()}-${Math.random().toString(36).slice(2,8)}`);
            const datos = {
                codigo: base.codigo, nombre: base.nombre, precio: base.precio, etiqueta: base.etiqueta,
                tamano: base.tamano, cantidad, cantidadLocal, cantidadBodega, minimo: base.minimo,
                observaciones: base.observaciones, foto: fotos[0] || "", fotos, fechaIngreso: fecha,
                fechaRegistro: new Date().toISOString(),
                ingresoId: loteId, tipoIngreso: "lote",
                historialPrecios: [{ precio: Number(base.precio), fecha: new Date().toISOString() }],
                ingresoLote: true, loteIngresoFecha: fecha,
                estado: cantidad <= 0 ? "Agotado" : (cantidad <= base.minimo ? "Poco inventario" : "Disponible")
            };
            const nuevo = await addDoc(collection(db, "peluches"), datos);
            const pelucheGuardado = { id: nuevo.id, ...datos };
            // Actualizar el estado local inmediatamente después de cada guardado.
            // Si el lote falla a mitad, el siguiente intento detectará estos códigos
            // y no volverá a crear los registros que ya llegaron a Firestore.
            nuevos.push(pelucheGuardado);
            peluches.unshift(pelucheGuardado);
            usadas.add(normalizar(base.etiqueta));
            actualizarResumen();
        }
        actualizarResumen();
        actualizarInterfazBusqueda();
        borrarBorradorIngreso();
        window.__ingresoLoteId = null;
        cerrarNuevoIngreso();
        alert(`✅ Ingreso guardado correctamente.\n\n🧸 Productos registrados: ${nuevos.length}\n📦 Unidades: ${nuevos.reduce((s,p)=>s+obtenerCantidad(p),0)}\n📅 Fecha: ${fecha}`);
    } catch (error) {
        console.error("Error guardando ingreso:", error);
        // Reflejar los registros que sí se guardaron antes del fallo.
        actualizarResumen();
        actualizarInterfazBusqueda();
        alert(`No se pudo completar el ingreso.\n\n${error.message || "Revisa tu conexión e inténtalo nuevamente."}\n\nLos productos que sí se guardaron ya están registrados; al reintentar, sus etiquetas se detectarán para evitar duplicarlos. El borrador se conserva para que no pierdas el avance.`);
        guardarBorradorIngreso();
    } finally {
        if (btn) { btn.disabled = false; btn.textContent = "💾 Guardar todo el ingreso"; }
    }
}

document.getElementById("btnNuevoIngreso")?.addEventListener("click", abrirNuevoIngreso);
document.getElementById("cerrarIngreso")?.addEventListener("click", cerrarNuevoIngreso);
document.getElementById("ingresoModal")?.addEventListener("click", e => { if (e.target.id === "ingresoModal") cerrarNuevoIngreso(); });
document.getElementById("btnAgregarFilaIngreso")?.addEventListener("click", () => { document.getElementById("ingresoFilas")?.appendChild(crearFilaIngreso()); programarGuardadoBorrador(); });
document.getElementById("ingresoFecha")?.addEventListener("change", programarGuardadoBorrador);
document.getElementById("btnGuardarIngreso")?.addEventListener("click", guardarNuevoIngreso);
document.getElementById("btnDescartarBorrador")?.addEventListener("click", () => { if (confirm("¿Descartar el avance del ingreso? Esta acción no afecta los peluches ya guardados.")) { borrarBorradorIngreso(); document.getElementById("ingresoFilas").innerHTML = ""; document.getElementById("ingresoFilas").appendChild(crearFilaIngreso()); document.getElementById("ingresoFecha").value = fechaHoyLocal(); } });

// Funciones utilizadas directamente desde el HTML.
window.editarPeluche =
    editarPeluche;

window.eliminarPeluche =
    eliminarPeluche;

window.abrirMovimiento =
    abrirMovimiento;

window.cambiarFotoTarjeta =
    cambiarFotoTarjeta;

window.alternarSeleccion = alternarSeleccion;
window.abrirDetalle = abrirDetalle;

window.abrirVisorPorId =
    abrirVisorPorId;

cerrarFormulario();
cargarPeluches();


document.getElementById("btnSinCodigo")?.addEventListener("click", async () => {
    await asignarCodigoBarrasSinEtiqueta();
    document.getElementById("etiqueta")?.focus();
});



// Filtros de ubicación: local / bodega.
function aplicarFiltroUbicacion(filtro) {
    filtroActivo = filtro;
    document.querySelectorAll(".filtro").forEach(boton => {
        boton.classList.toggle("activo", boton.dataset.filtro === filtro);
    });
    actualizarInterfazBusqueda();
}

document.getElementById("btnFiltroLocal")?.addEventListener(
    "click", () => aplicarFiltroUbicacion("local")
);
document.getElementById("btnFiltroBodega")?.addEventListener(
    "click", () => aplicarFiltroUbicacion("bodega")
);
document.getElementById("btnLimpiarFiltros")?.addEventListener(
    "click", () => aplicarFiltroUbicacion("todos")
);


// ============================================================
// CORRECCIÓN DEL MENÚ + HISTORIAL GLOBAL + ÚLTIMOS PELUCHES
// ============================================================

function abrirMenuPrincipal() {
    const menu = document.getElementById("menuLateral");
    const overlay = document.getElementById("menuOverlay");
    const boton = document.getElementById("btnMenu");
    if (!menu) return;
    menu.classList.add("abierto");
    if (overlay) {
        overlay.hidden = false;
        requestAnimationFrame(() => overlay.classList.add("visible"));
    }
    menu.setAttribute("aria-hidden", "false");
    boton?.setAttribute("aria-expanded", "true");
    document.body.classList.add("menu-abierto");
}

function cerrarMenuPrincipal() {
    const menu = document.getElementById("menuLateral");
    const overlay = document.getElementById("menuOverlay");
    const boton = document.getElementById("btnMenu");
    menu?.classList.remove("abierto");
    if (overlay) {
        overlay.classList.remove("visible");
        setTimeout(() => { if (!overlay.classList.contains("visible")) overlay.hidden = true; }, 220);
    }
    menu?.setAttribute("aria-hidden", "true");
    boton?.setAttribute("aria-expanded", "false");
    document.body.classList.remove("menu-abierto");
}

function desplazarA(id) {
    cerrarMenuPrincipal();
    document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
}

function activarFiltroDesdeMenu(filtro) {
    filtroActivo = filtro;
    document.querySelectorAll(".filtro").forEach(b => b.classList.toggle("activo", b.dataset.filtro === filtro));
    actualizarInterfazBusqueda();
    cerrarMenuPrincipal();
    document.getElementById("seccionPeluches")?.scrollIntoView({ behavior: "smooth", block: "start" });
}

function alternarModoRapido() {
    const activo = document.body.classList.toggle("modo-trabajo-rapido");
    const barra = document.getElementById("modoRapidoBarra");
    const boton = document.getElementById("btnMenuModoRapido");
    const estado = document.getElementById("menuModoRapido");
    if (barra) barra.hidden = !activo;
    if (boton) boton.setAttribute("aria-pressed", String(activo));
    if (estado) estado.textContent = activo ? "ON" : "OFF";
    cerrarMenuPrincipal();
    if (activo) document.getElementById("lista")?.scrollIntoView({ behavior: "smooth", block: "start" });
}

window.alternarModoRapido = alternarModoRapido;

function formatearFechaHistorial(fecha) {
    if (!fecha) return "Fecha no disponible";
    const d = new Date(fecha);
    if (Number.isNaN(d.getTime())) return String(fecha);
    return d.toLocaleString("es-GT", {
        day: "2-digit", month: "2-digit", year: "numeric",
        hour: "2-digit", minute: "2-digit"
    });
}

function obtenerMovimientosGlobales() {
    const movimientos = [];
    peluches.forEach(p => {
        (Array.isArray(p.movimientos) ? p.movimientos : []).forEach(m => {
            movimientos.push({ ...m, producto: p.nombre || "Peluche", codigo: p.codigo || "", id: p.id });
        });
    });
    return movimientos.sort((a,b) => new Date(b.fecha || 0) - new Date(a.fecha || 0));
}

function abrirHistorial(id = null) {
    const modal = document.getElementById("historialModal");
    const titulo = document.getElementById("historialProducto");
    const contenido = document.getElementById("historialContenido");
    if (!modal || !contenido) return;

    let movimientos = [];
    if (id) {
        const p = peluches.find(x => x.id === id);
        if (!p) return;
        movimientos = (Array.isArray(p.movimientos) ? p.movimientos : [])
            .map(m => ({ ...m, producto: p.nombre || "Peluche", codigo: p.codigo || "", id: p.id }))
            .sort((a,b) => new Date(b.fecha || 0) - new Date(a.fecha || 0));
        if (titulo) titulo.textContent = `${p.nombre || "Peluche"} · Historial`;
    } else {
        movimientos = obtenerMovimientosGlobales();
        if (titulo) titulo.textContent = "Todos los movimientos";
    }

    if (!movimientos.length) {
        contenido.innerHTML = `<div class="historial-item"><strong>📭 No hay movimientos registrados</strong><span>Cuando registres una entrada o salida aparecerá aquí.</span></div>`;
    } else {
        contenido.innerHTML = movimientos.map(m => {
            const esEntrada = m.tipo === "entrada";
            return `<div class="historial-item">
                <strong>${esEntrada ? "➕ Entrada" : "➖ Salida"} · ${escaparHTML(m.producto)}</strong>
                <span>${esEntrada ? "Se agregaron" : "Se retiraron"} <b>${numeroSeguro(m.cantidad)}</b> unidad(es) ${m.destino ? `en ${escaparHTML(m.destino)}` : ""}.</span>
                ${!id && m.codigo ? `<span>🏷️ ${escaparHTML(m.codigo)}</span>` : ""}
                <small>${formatearFechaHistorial(m.fecha)}</small>
            </div>`;
        }).join("");
    }
    modal.classList.add("abierto");
}

function cerrarHistorial() {
    document.getElementById("historialModal")?.classList.remove("abierto");
}

function actualizarUltimosPeluches() {
    const cont = document.getElementById("ultimosPeluches");
    if (!cont) return;

    const recientes = peluches
        .map((p, indice) => ({ p, indice }))
        .sort((a,b) => {
            const da = new Date(a.p.fechaRegistro || (a.p.fechaIngreso ? `${a.p.fechaIngreso}T12:00:00` : 0)).getTime();
            const db = new Date(b.p.fechaRegistro || (b.p.fechaIngreso ? `${b.p.fechaIngreso}T12:00:00` : 0)).getTime();
            return (db - da) || (a.indice - b.indice);
        })
        .map(x => x.p)
        .slice(0, 8);

    if (!recientes.length) {
        cont.innerHTML = `<div class="historial-item"><strong>🧸 Aún no hay peluches registrados.</strong><span>Cuando agregues productos aparecerán aquí.</span></div>`;
        return;
    }

    cont.innerHTML = recientes.map(p => {
        const fotoPrincipal = obtenerFotos(p)[0] || "";
        const cantidad = obtenerCantidad(p);
        const fecha = p.fechaIngreso ? new Date(`${p.fechaIngreso}T12:00:00`) : null;
        const fechaTexto = fecha && !Number.isNaN(fecha.getTime()) ? fecha.toLocaleDateString("es-GT", {day:"2-digit",month:"short",year:"numeric"}) : "Fecha no disponible";
        return `<article class="ultimo-card" data-ultimo-id="${escaparHTML(p.id)}" role="button" tabindex="0">
            ${fotoPrincipal ? `<img src="${escaparHTML(fotoPrincipal)}" alt="${escaparHTML(p.nombre || "Peluche")}">` : `<div class="ultimo-sin-foto">🧸</div>`}
            <strong>${escaparHTML(p.nombre || "Sin nombre")}</strong>
            <small>${escaparHTML(p.codigo || "Sin código")} · ${escaparHTML(p.tamano || p.medida || "Sin medida")}</small>
            <b>📦 ${cantidad} · 📅 ${escaparHTML(fechaTexto)}</b>
        </article>`;
    }).join("");

    cont.querySelectorAll("[data-ultimo-id]").forEach(card => {
        const id = card.dataset.ultimoId;
        card.addEventListener("click", () => abrirDetalle(id));
        card.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); abrirDetalle(id); } });
    });
}

// Sobrescribimos de forma segura la actualización para que los últimos registros
// se refresquen después de cargar, guardar, editar o mover inventario.
const _actualizarResumenOriginal = actualizarResumen;
actualizarResumen = function() {
    _actualizarResumenOriginal();
    actualizarUltimosPeluches();
    const unidades = peluches.reduce((suma, p) => suma + obtenerCantidad(p), 0);
    const menu = {
        menuTotalPeluche: peluches.length,
        menuTotalUnidades: unidades,
        menuTotalBajo: peluches.filter(p => estadoPeluche(p) === "Poco inventario").length,
        menuTotalAgotados: peluches.filter(p => estadoPeluche(p) === "Agotado").length
    };
    Object.entries(menu).forEach(([id, value]) => {
        const el = document.getElementById(id);
        if (el) el.textContent = value;
    });
    if (typeof actualizarMenuFavoritos === "function") actualizarMenuFavoritos();
};

// Menú hamburguesa.
document.getElementById("btnMenu")?.addEventListener("click", e => {
    e.stopPropagation();
    const abierto = document.getElementById("menuLateral")?.classList.contains("abierto");
    abierto ? cerrarMenuPrincipal() : abrirMenuPrincipal();
});
document.getElementById("cerrarMenu")?.addEventListener("click", cerrarMenuPrincipal);
document.getElementById("menuOverlay")?.addEventListener("click", cerrarMenuPrincipal);

// Acciones del menú lateral.
document.querySelectorAll("[data-menu-action]").forEach(boton => {
    boton.addEventListener("click", () => {
        const accion = boton.dataset.menuAction;
        if (accion === "inicio") return desplazarA("topPagina");
        if (accion === "peluches") return desplazarA("seccionPeluches");
        if (accion === "nuevo") { cerrarMenuPrincipal(); document.getElementById("btnNuevo")?.click(); return; }
        if (accion === "nuevoIngreso") { cerrarMenuPrincipal(); abrirNuevoIngreso(); return; }
        if (accion === "escanear") { cerrarMenuPrincipal(); document.getElementById("btnEscanear")?.click(); return; }
        if (accion === "foto") { cerrarMenuPrincipal(); document.getElementById("btnBuscarFoto")?.click(); return; }
        if (["prediccion","conteo","solicitudes","catalogo","categorias","duplicados"].includes(accion)) {
            cerrarMenuPrincipal();
            abrirModuloNuevo(accion);
            return;
        }
        if (accion === "ultimos" || accion === "estadisticas" || accion === "favoritos" || accion === "ingresos" || accion === "precios" || accion === "resumenHoy" || accion === "busquedas") {
            cerrarMenuPrincipal();
            abrirPanelExtra(accion);
            return;
        }
        if (accion === "rapido") return alternarModoRapido();
        if (accion === "bajo") return activarFiltroDesdeMenu("bajo");
        if (accion === "agotado") return activarFiltroDesdeMenu("agotado");
        if (accion === "historial") { abrirHistorial(); cerrarMenuPrincipal(); return; }
        if (accion === "etiquetas") { cerrarMenuPrincipal(); document.getElementById("btnImprimir")?.click(); return; }
        if (accion === "exportar") { cerrarMenuPrincipal(); document.getElementById("btnExportar")?.click(); return; }
        if (accion === "importar") { cerrarMenuPrincipal(); document.getElementById("btnImportar")?.click(); return; }
    });
});

// Historial desde el detalle de un peluche.
document.getElementById("detalleHistorial")?.addEventListener("click", () => {
    if (!detalleId) return;
    const id = detalleId;
    cerrarDetalle();
    abrirHistorial(id);
});
document.getElementById("cerrarHistorial")?.addEventListener("click", cerrarHistorial);
document.getElementById("historialModal")?.addEventListener("click", e => {
    if (e.target.id === "historialModal") cerrarHistorial();
});

document.getElementById("btnVerTodosRecientes")?.addEventListener("click", () => {
    desplazarA("seccionPeluches");
    const boton = document.querySelector('.filtro[data-filtro="todos"]');
    boton?.click();
});

// Atajos de teclado y cierre de menú/modal.
document.addEventListener("keydown", e => {
    if (e.key === "Escape") {
        cerrarMenuPrincipal();
        cerrarHistorial();
    }
});

// Primer pintado de la sección de recientes.
actualizarUltimosPeluches();

// ============================================================
// FUNCIONES NUEVAS ESTABLES
// ============================================================
const FAVORITOS_KEY = "registroPeluches_favoritos_v1";
const BUSQUEDAS_KEY = "registroPeluches_busquedas_v1";
let camaraFacingMode = "environment";
let linternaActiva = false;

function obtenerFavoritos(){
    try { const a=JSON.parse(localStorage.getItem(FAVORITOS_KEY)||"[]"); return new Set(Array.isArray(a)?a:[]); }
    catch(e){ return new Set(); }
}
function guardarFavoritos(set){ localStorage.setItem(FAVORITOS_KEY, JSON.stringify([...set])); }
function actualizarMenuFavoritos(){ const el=document.getElementById("menuTotalFavoritos"); if(el) el.textContent=obtenerFavoritos().size; }
function alternarFavorito(id){
    const set=obtenerFavoritos();
    set.has(id)?set.delete(id):set.add(id);
    guardarFavoritos(set); actualizarMenuFavoritos();
    if(document.getElementById("panelExtraModal")?.classList.contains("abierto")) abrirPanelExtra("favoritos");
}
function itemExtra(p, fav=false){
    const foto=obtenerFotos(p)[0];
    return `<div class="extra-item" data-extra-id="${escaparHTML(p.id)}">${foto?`<img src="${escaparHTML(foto)}" alt="">`:`<div class="sin-foto">🧸</div>`}<div style="flex:1"><strong>${escaparHTML(p.nombre||"Sin nombre")}</strong><small>${escaparHTML(p.codigo||"Sin código")} · ${escaparHTML(p.tamano||p.medida||"Sin medida")}</small></div><button type="button" class="favorito-btn ${fav?"favorito-activo":""}" data-fav-id="${escaparHTML(p.id)}">${fav?"⭐":"☆"}</button></div>`;
}
function obtenerBusquedasRecientes(){ try{ const a=JSON.parse(localStorage.getItem(BUSQUEDAS_KEY)||"[]"); return Array.isArray(a)?a:[]; }catch(e){return [];} }
function guardarBusquedaReciente(q){
    q=String(q||"").trim(); if(!q)return;
    try{ const a=obtenerBusquedasRecientes().filter(x=>normalizar(x)!==normalizar(q)); a.unshift(q); localStorage.setItem(BUSQUEDAS_KEY,JSON.stringify(a.slice(0,10))); }catch(e){}
}

function abrirPanelExtra(tipo){
    const modal=document.getElementById("panelExtraModal"), title=document.getElementById("extraTitulo"), sub=document.getElementById("extraSubtitulo"), cont=document.getElementById("extraContenido");
    if(!modal||!title||!sub||!cont)return;
    if(tipo==="ultimos"){
        title.textContent="🆕 Últimos peluches"; sub.textContent="Los productos ingresados más recientemente";
        const recientes=peluches.slice().sort((a,b)=>new Date(b.fechaRegistro||b.fechaIngreso||0)-new Date(a.fechaRegistro||a.fechaIngreso||0)).slice(0,20);
        cont.innerHTML=recientes.length?recientes.map(p=>itemExtra(p,obtenerFavoritos().has(p.id))).join(""):"<div class='extra-item'><strong>🧸 Aún no hay peluches registrados.</strong></div>";
    } else if(tipo==="estadisticas"){
        const unidades=peluches.reduce((s,p)=>s+obtenerCantidad(p),0), local=peluches.reduce((s,p)=>s+obtenerCantidadLocal(p),0), bodega=peluches.reduce((s,p)=>s+obtenerCantidadBodega(p),0), bajo=peluches.filter(p=>estadoPeluche(p)==="Poco inventario").length, agot=peluches.filter(p=>estadoPeluche(p)==="Agotado").length;
        title.textContent="📊 Estadísticas"; sub.textContent="Resumen del inventario, sin ganancias";
        cont.innerHTML=`<div class="extra-grid"><div class="extra-stat"><strong>${peluches.length}</strong><span>Tipos de peluches</span></div><div class="extra-stat"><strong>${unidades}</strong><span>Unidades</span></div><div class="extra-stat"><strong>${local}</strong><span>En local</span></div><div class="extra-stat"><strong>${bodega}</strong><span>En bodega</span></div><div class="extra-stat"><strong>${bajo}</strong><span>Inventario bajo</span></div><div class="extra-stat"><strong>${agot}</strong><span>Agotados</span></div></div>`;
    } else if(tipo==="favoritos"){
        const set=obtenerFavoritos(), fav=peluches.filter(p=>set.has(p.id));
        title.textContent="⭐ Favoritos"; sub.textContent=`${set.size} peluche(s) marcado(s)`;
        cont.innerHTML=fav.length?fav.map(p=>itemExtra(p,true)).join(""):"<div class='extra-item'><strong>⭐ No tienes favoritos todavía.</strong><small>Abre un peluche y agrégalo a favoritos.</small></div>";
    } else if(tipo==="ingresos"){
        title.textContent="📦 Historial de ingresos"; sub.textContent="Lotes y registros de entrada";
        const grupos=new Map(); peluches.forEach(p=>{const id=p.ingresoId||`fecha-${p.fechaIngreso||"sin-fecha"}-${p.id}`;if(!grupos.has(id))grupos.set(id,[]);grupos.get(id).push(p);});
        const arr=[...grupos.values()].sort((a,b)=>new Date(b[0].fechaRegistro||0)-new Date(a[0].fechaRegistro||0));
        cont.innerHTML=arr.length?arr.slice(0,50).map(ps=>`<div class="ingreso-resumen"><strong>📅 ${escaparHTML(ps[0].fechaIngreso||"Sin fecha")} · ${ps.length} tipo(s) · ${ps.reduce((s,p)=>s+obtenerCantidad(p),0)} unidad(es)</strong><small>${ps.map(p=>escaparHTML(p.nombre||"Sin nombre")).join(" · ")}</small><div class="ingreso-detalle">${ps.map(p=>`<div>🧸 <b>${escaparHTML(p.nombre||"Sin nombre")}</b> · ${obtenerCantidad(p)} unidad(es)</div>`).join("")}</div></div>`).join(""):"<div class='extra-item'><strong>📭 Aún no hay ingresos registrados.</strong></div>";
    } else if(tipo==="precios"){
        title.textContent="🏷️ Historial de precios"; sub.textContent="Cambios de precio guardados";
        const listaPrecios=peluches.filter(p=>Array.isArray(p.historialPrecios)&&p.historialPrecios.length>1);
        cont.innerHTML=listaPrecios.length?listaPrecios.map(p=>`<div class="extra-item"><div class="sin-foto">🏷️</div><div style="flex:1"><strong>${escaparHTML(p.nombre||"Sin nombre")}</strong><small>${escaparHTML(p.codigo||"")}</small><div class="precio-historial">${p.historialPrecios.slice().reverse().map(h=>`<div class="precio-item"><span>Q${escaparHTML(h.precio)}</span><small>${formatearFechaHistorial(h.fecha)}</small></div>`).join("")}</div></div></div>`).join(""):"<div class='extra-item'><strong>🏷️ No hay cambios de precio registrados todavía.</strong></div>";
    } else if(tipo==="resumenHoy"){
        const hoy=fechaHoyLocal(), ingresados=peluches.filter(p=>p.fechaIngreso===hoy), mov=obtenerMovimientosGlobales().filter(m=>String(m.fecha||"").slice(0,10)===hoy);
        title.textContent="📅 Resumen de hoy"; sub.textContent="Actividad del día";
        const ventasHoy=mov.filter(m=>m.tipo==="salida" && m.motivo==="Venta").reduce((s,m)=>s+numeroSeguro(m.cantidad),0), otrasSalidas=mov.filter(m=>m.tipo==="salida" && m.motivo!=="Venta").reduce((s,m)=>s+numeroSeguro(m.cantidad),0);
        cont.innerHTML=`<div class="extra-grid"><div class="extra-stat"><strong>${ingresados.length}</strong><span>Tipos ingresados hoy</span></div><div class="extra-stat"><strong>${ingresados.reduce((s,p)=>s+obtenerCantidad(p),0)}</strong><span>Unidades ingresadas</span></div><div class="extra-stat"><strong>${mov.filter(m=>m.tipo==="entrada").reduce((s,m)=>s+numeroSeguro(m.cantidad),0)}</strong><span>Unidades en entradas</span></div><div class="extra-stat"><strong>${ventasHoy}</strong><span>Unidades vendidas</span></div><div class="extra-stat"><strong>${otrasSalidas}</strong><span>Otras salidas (traslados/daños)</span></div></div><p class="ayuda">Solo las salidas marcadas como Venta se cuentan como ventas. Los movimientos anteriores sin motivo no se clasifican automáticamente.</p>`;
        const ranking=new Map();mov.filter(m=>m.tipo==="salida"&&m.motivo==="Venta").forEach(m=>ranking.set(m.id,(ranking.get(m.id)||0)+numeroSeguro(m.cantidad)));const top=[...ranking.entries()].sort((a,b)=>b[1]-a[1]).slice(0,5);if(top.length)cont.innerHTML+=`<h3>🏆 Más vendidos (según ventas registradas)</h3>`+top.map(([id,n],i)=>{const p=peluches.find(x=>x.id===id);return `<div class="extra-item"><b>${i+1}. ${escaparHTML(p?.nombre||"Producto")}</b><span>${n} unidad(es)</span></div>`;}).join("");
    } else if(tipo==="busquedas"){
        title.textContent="🔎 Búsquedas recientes"; sub.textContent="Últimos términos utilizados";
        const arr=obtenerBusquedasRecientes(); cont.innerHTML=arr.length?arr.map(q=>`<button type="button" class="extra-item busqueda-reciente" data-busqueda="${escaparHTML(q)}">🔎 <strong>${escaparHTML(q)}</strong></button>`).join(""):"<div class='extra-item'><strong>No hay búsquedas recientes.</strong></div>";
        cont.querySelectorAll("[data-busqueda]").forEach(b=>b.addEventListener("click",()=>{buscar.value=b.dataset.busqueda;filtroActivo="todos";actualizarInterfazBusqueda();cerrarPanelExtra();desplazarA("seccionPeluches");}));
    }
    cont.querySelectorAll("[data-extra-id]").forEach(x=>x.addEventListener("click",e=>{if(e.target.closest("[data-fav-id]"))return;abrirDetalle(x.dataset.extraId);}));
    cont.querySelectorAll("[data-fav-id]").forEach(x=>x.addEventListener("click",e=>{e.stopPropagation();alternarFavorito(x.dataset.favId);}));
    cont.querySelectorAll(".ingreso-resumen").forEach(x=>x.addEventListener("click",()=>x.classList.toggle("abierto")));
    modal.classList.add("abierto");
}
function cerrarPanelExtra(){document.getElementById("panelExtraModal")?.classList.remove("abierto");}
document.getElementById("cerrarExtra")?.addEventListener("click",cerrarPanelExtra);
document.getElementById("panelExtraModal")?.addEventListener("click",e=>{if(e.target.id==="panelExtraModal")cerrarPanelExtra();});


// ============================================================
// MÓDULOS DE APOYO DEL INVENTARIO (sin cuentas ni permisos)
// Los conteos y solicitudes se guardan en colecciones separadas;
// nunca modifican existencias hasta que el usuario confirma el ajuste.
// ============================================================
function fechaBonita(v){ try{return new Date(v).toLocaleDateString("es-GT");}catch(e){return "";} }
function prediccionPeluche(p){
    const mov=Array.isArray(p.movimientos)?p.movimientos:[];
    const desde=Date.now()-30*86400000;
    const ventas=mov.filter(m=>m.tipo==="salida" && (m.motivo==="Venta" || m.razon==="Venta") && new Date(m.fecha||0).getTime()>=desde).reduce((s,m)=>s+numeroSeguro(m.cantidad),0);
    const stock=obtenerCantidad(p), minimo=obtenerMinimo(p), diario=ventas/30;
    const dias=diario>0?Math.floor(stock/diario):null;
    return {ventas,stock,minimo,diario,dias,urgente:stock<=minimo || (dias!==null && dias<=14)};
}
function abrirModuloNuevo(tipo){
 const modal=document.getElementById("panelExtraModal"),title=document.getElementById("extraTitulo"),sub=document.getElementById("extraSubtitulo"),cont=document.getElementById("extraContenido"); if(!modal||!cont)return;
 const selectProductos=peluches.slice().sort((a,b)=>(a.nombre||"").localeCompare(b.nombre||"")).map(p=>`<option value="${escaparHTML(p.id)}">${escaparHTML(p.nombre||"Sin nombre")} · ${escaparHTML(p.codigo||"")}</option>`).join("");
 if(tipo==="prediccion"){
  title.textContent="🔮 Predicción de reabastecimiento";sub.textContent="Estimación orientativa según salidas registradas como venta en los últimos 30 días";
  const arr=peluches.map(p=>({p,d:prediccionPeluche(p)})).sort((a,b)=>(a.d.dias??9999)-(b.d.dias??9999));
  cont.innerHTML=arr.length ? '<div class="extra-lista">'+arr.map(({p,d})=>'<div class="extra-item" data-extra-id="'+escaparHTML(p.id)+'"><div style="flex:1"><strong>'+escaparHTML(p.nombre||"Sin nombre")+'</strong><small>'+escaparHTML(p.codigo||"")+' · Stock: '+d.stock+' · Mínimo: '+d.minimo+'</small><small>Ventas registradas (30 días): '+d.ventas+' · '+(d.diario?('Agotamiento estimado: '+d.dias+' día(s)'):'Sin ventas registradas suficientes para estimar')+'</small></div><b>'+(d.urgente?'⚠️ Pedir':'✅ Estable')+'</b></div>').join('')+'</div><p class="ayuda">La estimación solo es fiable si las salidas se registran como ventas. No genera pedidos automáticamente.</p>' : '<p>No hay productos registrados.</p>';
 } else if(tipo==="conteo"){
  title.textContent="🧮 Conteo físico";sub.textContent="Compara las unidades contadas con el inventario registrado";
  cont.innerHTML=`<form id="formConteoFisico" class="form-modulo"><label>Producto<select id="conteoProducto" required>${selectProductos}</select></label><label>Ubicación<select id="conteoUbicacion"><option value="local">Local</option><option value="bodega">Bodega</option></select></label><label>Cantidad contada<input id="conteoCantidad" type="number" min="0" step="1" required></label><button class="btn-guardar" type="submit">Comparar y guardar conteo</button></form><div id="resultadoConteo" class="ayuda">El conteo queda guardado como registro. No cambia automáticamente las existencias.</div>`;
 } else if(tipo==="solicitudes"){
  title.textContent="📨 Solicitudes de bodega";sub.textContent="Registra lo que se necesita solicitar; no mueve existencias";
  cont.innerHTML=`<form id="formSolicitudBodega" class="form-modulo"><label>Producto<select id="solProducto" required>${selectProductos}</select></label><label>Cantidad solicitada<input id="solCantidad" type="number" min="1" step="1" value="1" required></label><label>Nota<textarea id="solNota" rows="2" placeholder="Ej. Reponer para exhibición"></textarea></label><button class="btn-guardar" type="submit">Guardar solicitud</button></form><div id="listaSolicitudes" class="ayuda">Cargando solicitudes…</div>`;
  cargarSolicitudesBodega();
 } else if(tipo==="catalogo"){
  title.textContent="🛍️ Catálogo para vendedores";sub.textContent="Vista sencilla para consultar productos, medidas y precios";
  cont.innerHTML='<div class="catalogo-controles"><input id="filtroCatalogo" type="search" placeholder="Buscar producto…"><button type="button" id="imprimirCatalogo" class="btn-guardar">Imprimir catálogo</button></div><div id="catalogoVendedores" class="catalogo-grid">'+peluches.map(p=>{const f=obtenerFotos(p)[0];const img=f?'<img src="'+escaparHTML(f)+'" alt="'+escaparHTML(p.nombre||"Peluche")+'">':'<div class="catalogo-sin-foto">🧸</div>';return '<article class="catalogo-producto">'+img+'<strong>'+escaparHTML(p.nombre||"Sin nombre")+'</strong><small>'+escaparHTML(p.categoria||"")+' '+escaparHTML(p.coleccion||"")+' · '+escaparHTML(p.varianteTamano||p.medida||p.tamano||"")+' '+escaparHTML(p.color||"")+'</small><b>Q'+numeroSeguro(p.precio).toFixed(2)+'</b><small>'+(obtenerCantidad(p)>0?'Disponible':'Agotado')+'</small></article>';}).join('')+'</div>';
 } else if(tipo==="categorias"){
  title.textContent="🗂️ Categorías y variantes";sub.textContent="Clasifica cada producto por categoría, colección, tamaño y color";
  cont.innerHTML=`<form id="formCategoria" class="form-modulo"><label>Producto<select id="catProducto" required>${selectProductos}</select></label><label>Categoría<input id="catNombre" placeholder="Ej. Personajes, animales…"></label><label>Colección<input id="catColeccion" placeholder="Ej. Navidad, Stitch…"></label><label>Tamaño / medida<input id="catTamano" placeholder="Ej. 25 cm, grande…"></label><label>Color<input id="catColor" placeholder="Ej. Rosado, azul…"></label><button class="btn-guardar" type="submit">Guardar clasificación</button></form><div id="clasificacionActual" class="ayuda"></div>`;
  cont.querySelector("#catProducto")?.addEventListener("change",mostrarClasificacionActual); mostrarClasificacionActual();
 } else if(tipo==="duplicados"){
  title.textContent="🧩 Posibles duplicados";sub.textContent="Solo señala coincidencias; no elimina ni combina registros";
  const grupos=new Map(); peluches.forEach(p=>{const k=[normalizar(p.codigo||""),normalizar(p.nombre||""),normalizar(p.medida||p.tamano||"")].join("|");if(k.replaceAll("|","").trim()){if(!grupos.has(k))grupos.set(k,[]);grupos.get(k).push(p);}});
  const dup=[...grupos.values()].filter(g=>g.length>1);
  cont.innerHTML=dup.length?dup.map(g=>`<div class="bloque-duplicado"><strong>Coincidencia de código, nombre y medida (${g.length})</strong>${g.map(p=>`<div class="extra-item" data-extra-id="${escaparHTML(p.id)}"><div style="flex:1"><b>${escaparHTML(p.nombre||"")}</b><small>${escaparHTML(p.codigo||"")} · ${escaparHTML(p.medida||p.tamano||"")} · Local ${obtenerCantidadLocal(p)} · Bodega ${obtenerCantidadBodega(p)} · Q${numeroSeguro(p.precio)}</small></div><span>Ver</span></div>`).join("")}<p class="ayuda">Revisa fotos, fecha, precio y existencias antes de decidir. Los registros se conservan.</p></div>`).join(""):`<div class="extra-item"><strong>✅ No se encontraron coincidencias exactas por código, nombre y medida.</strong></div>`;
 }
 cont.querySelectorAll("[data-extra-id]").forEach(el=>el.addEventListener("click",()=>abrirDetalle(el.dataset.extraId)));
 modal.classList.add("abierto");
}
function mostrarClasificacionActual(){const c=document.getElementById("clasificacionActual"),s=document.getElementById("catProducto");if(!c||!s)return;const p=peluches.find(x=>x.id===s.value);c.textContent=p?`Actual: ${p.categoria||"Sin categoría"} · ${p.coleccion||"Sin colección"} · ${p.varianteTamano||p.medida||p.tamano||"Sin tamaño"} · ${p.color||"Sin color"}`:"";}
async function cargarSolicitudesBodega(){const el=document.getElementById("listaSolicitudes");if(!el)return;try{const snap=await getDocs(collection(db,"solicitudesBodega"));const docs=snap.docs.map(d=>({id:d.id,...d.data()})).sort((a,b)=>new Date(b.fecha||0)-new Date(a.fecha||0)).slice(0,30);el.innerHTML=docs.length?docs.map(s=>`<div class="extra-item"><div style="flex:1"><b>${escaparHTML(s.nombre||"Producto")}</b><small>${s.cantidad} unidad(es) · ${fechaBonita(s.fecha)} · ${escaparHTML(s.nota||"")}</small></div><span>${escaparHTML(s.estado||"Pendiente")}</span></div>`).join(""):"Aún no hay solicitudes guardadas.";}catch(e){el.textContent="No se pudieron cargar solicitudes. Verifica la conexión con Firebase.";}}
document.addEventListener("submit",async e=>{
 if(e.target.id==="formConteoFisico"){
  e.preventDefault();const id=document.getElementById("conteoProducto").value,p=peluches.find(x=>x.id===id),ubic=document.getElementById("conteoUbicacion").value,contado=Number(document.getElementById("conteoCantidad").value);if(!p||!Number.isInteger(contado)||contado<0)return;const sistema=ubic==="local"?obtenerCantidadLocal(p):obtenerCantidadBodega(p),dif=contado-sistema;
  try{await addDoc(collection(db,"conteosFisicos"),{productoId:id,nombre:p.nombre||"",codigo:p.codigo||"",ubicacion:ubic,cantidadSistema:sistema,cantidadContada:contado,diferencia:dif,fecha:new Date().toISOString()});document.getElementById("resultadoConteo").textContent=`Conteo guardado. Sistema: ${sistema}; contado: ${contado}; diferencia: ${dif>0?"+":""}${dif}. Las existencias no se modificaron.`;}catch(err){document.getElementById("resultadoConteo").textContent="No se pudo guardar el conteo. Revisa la conexión.";}
 }
 if(e.target.id==="formSolicitudBodega"){
  e.preventDefault();const p=peluches.find(x=>x.id===document.getElementById("solProducto").value),cantidad=Number(document.getElementById("solCantidad").value),nota=document.getElementById("solNota").value.trim();if(!p||!Number.isInteger(cantidad)||cantidad<1)return;
  try{await addDoc(collection(db,"solicitudesBodega"),{productoId:p.id,nombre:p.nombre||"",codigo:p.codigo||"",cantidad,nota,estado:"Pendiente",fecha:new Date().toISOString()});e.target.reset();await cargarSolicitudesBodega();}catch(err){alert("No se pudo guardar la solicitud. Revisa la conexión con Firebase.");}
 }
 if(e.target.id==="formCategoria"){
  e.preventDefault();const id=document.getElementById("catProducto").value,p=peluches.find(x=>x.id===id);if(!p)return;const datos={categoria:document.getElementById("catNombre").value.trim(),coleccion:document.getElementById("catColeccion").value.trim(),varianteTamano:document.getElementById("catTamano").value.trim(),color:document.getElementById("catColor").value.trim()};try{await updateDoc(doc(db,"peluches",id),datos);Object.assign(p,datos);document.getElementById("clasificacionActual").textContent="Clasificación guardada correctamente.";}catch(err){document.getElementById("clasificacionActual").textContent="No se pudo guardar. Revisa la conexión con Firebase.";}
 }
});
document.addEventListener("input",e=>{if(e.target.id==="filtroCatalogo"){const q=normalizar(e.target.value);document.querySelectorAll(".catalogo-producto").forEach(el=>el.hidden=!normalizar(el.textContent).includes(q));}});
document.addEventListener("click",e=>{if(e.target.id==="imprimirCatalogo")window.print();});

// Cámara con vista visible, cambio de cámara y linterna cuando el navegador lo permite.
async function reiniciarScanner(){
    await cerrarScanner();
    setTimeout(()=>abrirScanner(),150);
}
async function cambiarCamara(){
    camaraFacingMode=camaraFacingMode==="environment"?"user":"environment";
    await reiniciarScanner();
}
async function alternarLinterna(){
    try{
        const video=document.querySelector("#reader video");
        const track=video?.srcObject?.getVideoTracks?.()[0];
        if(!track){alert("La cámara todavía no está lista.");return;}
        const caps=track.getCapabilities?.();
        if(!caps?.torch){alert("Tu navegador/teléfono no permite controlar la linterna desde esta página.");return;}
        linternaActiva=!linternaActiva;
        await track.applyConstraints({advanced:[{torch:linternaActiva}]});
        const b=document.getElementById("btnLinterna"); if(b)b.textContent=linternaActiva?"💡 Apagar linterna":"💡 Linterna";
    }catch(e){console.warn(e);alert("No se pudo controlar la linterna.");}
}
document.getElementById("btnCambiarCamara")?.addEventListener("click",cambiarCamara);
document.getElementById("btnLinterna")?.addEventListener("click",alternarLinterna);
actualizarMenuFavoritos();

window.addEventListener("beforeunload",()=>{try{guardarBorradorIngreso?.();}catch(e){}});

buscar?.addEventListener("change",()=>guardarBusquedaReciente(buscar.value));
buscar?.addEventListener("keydown",e=>{if(e.key==="Enter")guardarBusquedaReciente(buscar.value);});


// ============================================================
// BÚSQUEDA LOCAL POR FOTO (similitud visual aproximada)
// ============================================================
(function iniciarBusquedaPorFoto() {
    const boton = document.getElementById("btnBuscarFoto");
    const modal = document.getElementById("fotoBusquedaModal");
    const cerrar = document.getElementById("cerrarFotoBusqueda");
    const input = document.getElementById("fotoBusquedaInput");
    const estado = document.getElementById("fotoBusquedaEstado");
    const preview = document.getElementById("fotoBusquedaPreview");
    const resultados = document.getElementById("fotoBusquedaResultados");
    if (!boton || !modal || !input || !estado || !preview || !resultados) return;

    const abrir = () => {
        modal.classList.add("abierto");
        input.value = "";
        preview.hidden = true;
        preview.innerHTML = "";
        resultados.innerHTML = "";
        estado.textContent = "Selecciona una foto para comenzar.";
    };
    const cerrarModal = () => {
        modal.classList.remove("abierto");
        input.value = "";
    };
    boton.addEventListener("click", abrir);
    cerrar?.addEventListener("click", cerrarModal);
    modal.addEventListener("click", e => { if (e.target === modal) cerrarModal(); });

    function vectorImagen(origen) {
        return new Promise((resolve, reject) => {
            const img = new Image();
            if (typeof origen === "string") img.crossOrigin = "anonymous";
            img.onload = () => {
                try {
                    const canvas = document.createElement("canvas");
                    canvas.width = 12;
                    canvas.height = 12;
                    const ctx = canvas.getContext("2d", { willReadFrequently: true });
                    ctx.drawImage(img, 0, 0, 12, 12);
                    const px = ctx.getImageData(0, 0, 12, 12).data;
                    const v = [];
                    for (let i = 0; i < px.length; i += 4) {
                        // Color y luminosidad reducidos a una escala comparable.
                        v.push(px[i] / 255, px[i + 1] / 255, px[i + 2] / 255);
                    }
                    resolve(v);
                } catch (err) { reject(err); }
            };
            img.onerror = () => reject(new Error("No se pudo leer la imagen"));
            if (origen instanceof Blob) img.src = URL.createObjectURL(origen);
            else img.src = origen;
        });
    }

    function distancia(a, b) {
        if (!a || !b || a.length !== b.length) return Infinity;
        let suma = 0;
        for (let i = 0; i < a.length; i++) suma += Math.abs(a[i] - b[i]);
        return suma / a.length;
    }

    input.addEventListener("change", async () => {
        const archivo = input.files?.[0];
        if (!archivo) return;
        resultados.innerHTML = "";
        estado.textContent = "Analizando la foto y comparándola con las imágenes del inventario...";
        preview.hidden = false;
        preview.style.margin = "12px 0";
        preview.style.textAlign = "center";
        const urlLocal = URL.createObjectURL(archivo);
        preview.innerHTML = `<img src="${urlLocal}" alt="Foto seleccionada" style="max-width:100%;max-height:240px;object-fit:contain;border-radius:12px">`;
        try {
            const referencia = await vectorImagen(archivo);
            const candidatos = [];
            let noLeidas = 0;
            for (const p of peluches) {
                const fotos = obtenerFotos(p);
                if (!fotos.length) continue;
                let mejor = Infinity;
                for (const url of fotos.slice(0, 2)) {
                    try {
                        const v = await vectorImagen(url);
                        mejor = Math.min(mejor, distancia(referencia, v));
                    } catch (e) { noLeidas++; }
                }
                if (Number.isFinite(mejor)) candidatos.push({ p, distancia: mejor });
            }
            candidatos.sort((a, b) => a.distancia - b.distancia);
            const mejores = candidatos.slice(0, 12);
            if (!mejores.length) {
                estado.textContent = noLeidas
                    ? "No fue posible comparar las fotos guardadas. Puede que el servidor de imágenes no permita la lectura desde esta página."
                    : "No hay peluches con fotografías para comparar.";
                return;
            }
            estado.textContent = `Se encontraron ${candidatos.length} posibles coincidencias. Los primeros son los más parecidos por color y apariencia general.`;
            resultados.style.display = "grid";
            resultados.style.gap = "10px";
            resultados.innerHTML = mejores.map(({p, distancia: d}) => {
                const f = obtenerFotos(p)[0];
                const similitud = Math.max(0, Math.min(99, Math.round((1 - d) * 100)));
                return `<button type="button" class="foto-busqueda-resultado" data-foto-id="${escaparHTML(p.id)}" style="display:flex;align-items:center;gap:12px;width:100%;padding:10px;border:1px solid #e5e7eb;border-radius:12px;background:#fff;text-align:left;cursor:pointer;color:inherit">
                    ${f ? `<img src="${escaparHTML(f)}" alt="" loading="lazy" style="width:76px;height:76px;flex:0 0 76px;object-fit:cover;border-radius:9px">` : `<span style="width:76px;height:76px;display:grid;place-items:center">🧸</span>`}
                    <span style="display:grid;gap:4px;min-width:0"><strong>${escaparHTML(p.nombre || "Sin nombre")}</strong><small>${escaparHTML(p.codigo || "Sin código")} · ${escaparHTML(p.tamano || p.medida || "Sin medida")}</small><small>Similitud de color/apariencia: ${similitud}%</small></span>
                </button>`;
            }).join("");
            resultados.querySelectorAll("[data-foto-id]").forEach(el => el.addEventListener("click", () => {
                const id = el.dataset.fotoId;
                cerrarModal();
                abrirDetalle(id);
            }));
        } catch (error) {
            console.error("Error en búsqueda por foto:", error);
            estado.textContent = "No se pudo analizar esa imagen. Prueba con otra fotografía.";
        }
    });
})();


// Apariencia clara/oscura: conserva la elección en este dispositivo.
(function iniciarTema() {
    const boton = document.getElementById("btnTema");
    if (!boton) return;
    let oscuro = false;
    try { oscuro = localStorage.getItem("registroPeluchesTema") === "oscuro"; } catch (_) {}
    const aplicar = () => {
        document.body.classList.toggle("tema-oscuro", oscuro);
        boton.setAttribute("aria-pressed", String(oscuro));
        boton.setAttribute("aria-label", oscuro ? "Activar modo claro" : "Activar modo oscuro");
        boton.innerHTML = oscuro ? '☀️ <span>Modo claro</span>' : '🌙 <span>Modo oscuro</span>';
        const meta = document.querySelector('meta[name="theme-color"]');
        if (meta) meta.setAttribute("content", oscuro ? "#211a2b" : "#b56acb");
    };
    aplicar();
    boton.addEventListener("click", () => {
        oscuro = !oscuro;
        try { localStorage.setItem("registroPeluchesTema", oscuro ? "oscuro" : "claro"); } catch (_) {}
        aplicar();
    });
})();




