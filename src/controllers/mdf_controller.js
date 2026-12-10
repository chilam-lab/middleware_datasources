var debug = require('debug')('verbs:controller')
var config = require('../../config')
const axios = require("axios");
const { v4: uuidv4 } = require('uuid');
const crossfilter = require('crossfilter')
const d3 = require('d3')

const redis_client = require('../Utils/redisClient');
var verb_utils = require('../Utils/verb_utils')
const db = require('../Utils/db');
const { usersDb } = db;
const { getCellsForOwnedCollection, getCollectionContext } = require('../Utils/terceros_utils');
const { runValidation, fullModelRecall } = require('../Utils/validation');
const net_utils = require('../Utils/net_utils');

console.log("*** host species: " + config.server_species.host)
console.log("*** host snib: " + config.server_snib.host)

let sourcesDict = {};

// Fuentes de capas con selector de un solo elemento y endpoint /secuencia propio
// (DEM = 4, uso de suelo = 5): su primer nivel se pide con "<variable> = " y el
// navegador delega la transición al middleware de la fuente.
const SECUENCIA_SOURCES = [4, 5];

async function loadSourcesDict() {
  const rows = await db.any(
    'SELECT * FROM mdf_data_sources WHERE activo = TRUE ORDER BY id_source'
  );
  const newDict = {};
  for (const row of rows) {
    const host = (config[row.host_env_key] || {}).host || '';
    newDict[row.id_source] = {
      id_source:     row.id_source,
      nombre:        row.nombre,
      url_catvar:    host + row.path_catvar,
      url_secuencia: host + row.path_secuencia,
      url_variables: host + row.path_variables,
      url_data:      host + row.path_data,
      query_limit:   row.query_limit || 1000
    };
  }
  sourcesDict = newDict;
  console.log(`✅ sourcesDict cargado: ${Object.keys(sourcesDict).length} fuentes`);
}

exports.loadSourcesDict = loadSourcesDict;

const url_gridid = config.server_regions.host + "/regions/region-cells/"
const url_geojson = config.server_regions.host + "/regions/region-grids/"

exports.get_sources = async function(req, res) {

	debug("get_sources")

	const fuentes = Object.values(sourcesDict).map(fuente => ({
	    id_source: fuente.id_source,
	    nombre: fuente.nombre
	  }));

	res.status(200).json({
		response: fuentes
	})

}


exports.reload_sources = async function(_req, res) {
	try {
		await loadSourcesDict();
		res.status(200).json({ message: 'sourcesDict recargado', count: Object.keys(sourcesDict).length });
	} catch (error) {
		console.error('❌ Error recargando sourcesDict:', error.message);
		res.status(500).json({ error: 'Error al recargar fuentes de datos' });
	}
}


exports.get_variables = async function(req, res) {

	debug("get_variables")

	let id_source = verb_utils.getParam(req, 'id_source', 1)
	let fuente = sourcesDict[id_source];

	console.log("fuente: " + fuente.url_catvar)

	const config = {
      headers: {
          'Content-Type': 'application/json',
      }
  };

	try {

    	const response = await axios.get(fuente.url_catvar, config);
    	// console.log(response.data)

    	res.status(200).json({
				data: response.data
			})

    			      
  } 
  catch (error) {
    	console.error(`❌ Error enviando a ${fuente.url_catvar}:`, error.message);

    	return res.status(404).json({ 
	  		error: 'Error la llamar el servicio' 
	  	});

  }
	

}


exports.getTaxonList = async function(req, res) {

	debug("getTaxonList")

	let source_id = verb_utils.getParam(req, 'source_id', 1)
	let fuente = sourcesDict[source_id];
	// console.log("fuente: " + fuente.url_catvar)

	
	const config = {
      headers: {
          'Content-Type': 'application/json',
      }
  };

	try {

    	const response = await axios.get(fuente.url_catvar, config);
    	// console.log(response.data.data)

    	let taxon_list = response.data.data.map(function(item){
    		return {
    			variable_id:item.id,
    			variable: item.variable
    		}
    	})

    	res.status(200).json({
				data: taxon_list
			})

    			      
  } 
  catch (error) {
    	console.error(`❌ Error enviando a ${fuente.url_catvar}:`, error.message);

    	return res.status(404).json({ 
	  		error: 'Error la llamar el servicio' 
	  	});

  }
	

}


exports.getTaxonFromString = async function(req, res) {

	debug("getTaxonFromString")

	let variable_id = verb_utils.getParam(req, 'variable_id', 7)
	let variable = verb_utils.getParam(req, 'variable', "especie")
	let taxon_string = verb_utils.getParam(req, 'taxon_string', "")
	let source_id = verb_utils.getParam(req, 'source_id', 1)

	let fuente = sourcesDict[source_id];
	let url = fuente.url_catvar + "/" + variable_id
	console.log("url: + " + url)
	
	
	const config = {
      headers: {
          'Content-Type': 'application/json',
      }
  };

  // Sin texto: lista el primer nivel completo (lo usa el selector para
  // precargar fuentes de capas con una sola opción). WorldClim lo hace con
  // q vacío; DEM y uso de suelo ya responden su fuente con "<variable> = " y
  // con q vacío devolverían los rangos/clases.
  const vacio = String(taxon_string ?? '').trim() === ''
  let query = (vacio && !SECUENCIA_SOURCES.includes(Number(source_id))) ? '' : variable + " = " + taxon_string

  // match: 'prefix' → las fuentes buscan también el nivel especie por inicio
  // ("lyn" → Lynx rufus); sin esto, especie compara exacto y nunca hay
  // sugerencias.
  let body = {
			q: query, 
			offset: 0, 
			limit: 10,
			match: 'prefix'
	}

	console.log(body)

	try {

    	const response = await axios.post(url, body, config);
    	// console.log(response.data)

    	res.status(200).json({
				data: response.data.data ?? []
			})


  }
  catch (error) {
    	// Upstream 404 means "no results found" — return empty array instead of error
    	if (error.response && error.response.status === 404) {
    		return res.status(200).json({ data: [] });
    	}

    	console.error(`❌ Error enviando a ${fuente.url_catvar}:`, error.message);

    	return res.status(404).json({
	  		error: 'Error la llamar el servicio'
	  	});

  }


}



exports.getTaxonChildren = async function(req, res) {

	debug("getTaxonChildren")

	let parentLevel = verb_utils.getParam(req, 'parentLevel', 'reino')
	let parentValue = verb_utils.getParam(req, 'parentValue', '')
	let childLevel = verb_utils.getParam(req, 'childLevel', '')
	let source_id = verb_utils.getParam(req, 'source_id', 1)
	let fuente = sourcesDict[source_id];

	console.log("parentLev    el: " + parentLevel)
	console.log("parentValue: " + parentValue)
	console.log("childLevel: " + childLevel)
	console.log("source_id: " + source_id)

	let url = fuente.url_secuencia
	console.log("url: + " + url)


	const config = {
      headers: {
          'Content-Type': 'application/json',
      }
  };

	// Casos DEM (4) y uso de suelo (5): delega al endpoint secuencia de su middleware
	// (elevation_q<n> → categoria, usv_<serie> → clase_usv).
	if (SECUENCIA_SOURCES.includes(Number(source_id))) {
		try {
			const body = {
				variableLevel: parentLevel,
				variableValue: parentValue,
				nextVariableLevel: childLevel
			};
			const response = await axios.post(fuente.url_secuencia, body, config);
			const raw = response.data?.data || [];
			const items = raw.map((row) => ({
				value: String(row.value ?? ''),
				label: String(row.label ?? row.value ?? ''),
				meta: { ...row }
			}));
			return res.status(200).json(items);
		} catch (error) {
			console.error(`❌ Error en secuencia de la fuente ${source_id} (${fuente.url_secuencia}):`, error.message);
			return res.status(500).json({ error: 'Error al obtener categorías desde secuencia' });
		}
	}

  let body = {
			variableLevel: parentLevel,
			variableValue: parentValue,
			nextVariableLevel: childLevel
	}

	try {

    	const response = await axios.post(url, body, config);
    	console.log(response.data.data)

    	const raw = response.data.data

    	const items = (raw || []).map((row) => {
        const key = Object.keys(row)[0];
        const val = (row[key] ?? '').toString().trim();

        // Caso WorldClim (source_id=2)
        if (Number(source_id) === 2) {
          // Rango items have `tag` field; Layer items have `layer`+`label`
          if (row.tag != null) {
            const tagParts = String(row.tag).split(':');
            const rounded = tagParts.length === 2
              ? `${parseFloat(tagParts[0]).toFixed(2)} : ${parseFloat(tagParts[1]).toFixed(2)}`
              : String(row.tag);
            const layer = String(row.layer || '').trim();
            const display = layer ? `${layer} [${rounded}]` : rounded;
            return {
              value: String(row.value ?? val),
              label: display,
              meta: { sourceKey: key, ...row }
            };
          }

          // Layer items: "bio001 - Annual Mean Temperature"
          const code = (row.layer ?? '').toString().trim();
          const human = (row.label ?? '').toString().trim();
          const display = (code && human) ? `${code} - ${human}` : (code || human || val);
          return {
            value: code || val,
            label: display,
            meta: { sourceKey: key, ...row }
          };
        }

        // Resto de fuentes (comportamiento actual)
        return {
          value: (row.label ?? '').toString().trim() || val,
          label: val,
          meta: { sourceKey: key, ...row }
        };
      });




			return res.status(200).json(items);
    	
    	// res.status(200).json({
			// 	data: response.data.data
			// })

    			      
  } 
  catch (error) {
    	console.error(`❌ Error enviando a ${fuente.url_catvar}:`, error.message);

    	return res.status(404).json({ 
	  		error: 'Error la llamar el servicio' 
	  	});

  }
	

}



exports.getOccOnMap = async function(req, res) {

	debug("getOccOnMap")

	let grid_id = verb_utils.getParam(req, 'grid_id', 1)
	let array_splist = verb_utils.getParam(req, 'array_splist', [])
	let source_id = verb_utils.getParam(req, 'source_id', 1)
	// Filtros del target (fecha, sin fecha, fósiles), igual que en getEpsScrRelation.
	const target_filters = buildTargetFilters(verb_utils.getParam(req, 'filters', null))

	const fuente = sourcesDict[source_id];
  if (!fuente) {
    return res.status(400).json({ error: 'source_id inválido' });
  }


  const urlQuery = fuente.url_variables; // PASO 1
  const urlData  = fuente.url_data;  // PASO 2

  if (!urlQuery || !urlData) {
    return res.status(500).json({ error: 'Configuración de fuente incompleta (url_query / url_data)' });
  }

	
	console.log("url_variables: + " + urlQuery);
	console.log("url_data: + " + urlData);
	
	const axiosCfg = { headers: { 'Content-Type': 'application/json' } };

	const config = {
      headers: {
          'Content-Type': 'application/json',
      }
  };

  try {
    // =========================
    // PASO 1: obtener level_id
    // =========================

    // console.log(array_splist)

    // Para cada item del array, construimos q y pedimos level_id
    const levelIdArrays = await Promise.all(
      
      array_splist.map(async (item) => {

      	// console.log(item)
        
        // Limpieza mínima del valor (si lleva espacios => comillas)
        const nivel = String(item.nivel || '').trim();
        const valorRaw = String(item.valor || '').trim();
        const valor = /\s/.test(valorRaw) ? `${valorRaw}` : valorRaw;
        const q = `${nivel} = ${valor}`;

        // console.log("q: " + q);

        // Todas las páginas (antes solo las primeras query_limit filas).
        const rows = await fetchAllVariableRows(fuente, q);
        const collected = [];

        for (const row of rows) {
          const ids = Array.isArray(row.level_id)
            ? row.level_id
            : (row.level_id != null ? [row.level_id] : []);
          for (const id of ids) {
            if (id != null) collected.push(Number(id));
          }
        }

        return collected;
      })

    );

    // console.log("En espera de consumo del servicio");
    // console.log(levelIdArrays);

    // Unificar y deduplicar level_id
    const levelsSet = new Set();
    for (const arr of levelIdArrays) {
      for (const id of (arr || [])) {
        if (!Number.isNaN(id)) levelsSet.add(Number(id));
      }
    }

    const levels_id = Array.from(levelsSet);
    if (levels_id.length === 0) {
      // No hay nada que consultar en el paso 2
      return res.status(200).json({ data: [], summary: { species: 0, occurrences: 0, cells: 0 } });
    }

    // console.log(levels_id);

    // ====================================================
    // PASO 2: obtener cells por los level_id (en un batch)
    // ====================================================
    // Si esperas MUCHOS level_id, podrías trocear en chunks:
    const chunkSize = 800; // ajusta si tu API tiene límites
    const chunks = [];

    for (let i = 0; i < levels_id.length; i += chunkSize) {
      chunks.push(levels_id.slice(i, i + chunkSize));
    }


    const dataResponses = await Promise.all(
      chunks.map(async (levelsChunk) => {
        const bodyData = {
          grid_id,
          levels_id: levelsChunk,
          filter_names: target_filters.filter_names,
          filter_values: target_filters.filter_values,
          with_counts: true
        };
        const resp = await axios.post(urlData, bodyData, axiosCfg);
        return resp.data; // se espera un array de objetos con "cells"
      })
    );

    // dataResponses es un array de arrays; aplanamos
    const flatData = dataResponses.flat();

    // ====================================
    // CONTABILIZAR FRECUENCIAS DE CELDAS
    // ====================================
    const freq = new Map(); // cell_id -> occ

    for (const row of flatData) {
      const cells = Array.isArray(row?.cells) ? row.cells : [];
      for (const cellId of cells) {
        const cid = Number(cellId);
        if (Number.isNaN(cid)) continue;
        freq.set(cid, (freq.get(cid) || 0) + 1);
      }
    }

    // Convertir a arreglo [{ cell_id, occ }]
    const result = Array.from(freq.entries()).map(([cell_id, occ]) => ({ cell_id, occ }));
    // (opcional) ordenar por occ desc
    result.sort((a, b) => b.occ - a.occ);

    // Resumen para el mapa de Target (como el cuadro "Resumen" de la v1):
    // registros de la fuente que pasan los filtros (n_occ, en toda su
    // extensión, no solo la región) y celdas de la malla con presencia.
    // cells = celdas dentro de la región del análisis (igual que ni en
    // getEpsScrRelation); si no se puede obtener la región, todas.
    let regionCells = null;
    try { regionCells = (await getGridLength(grid_id)).regionCellsSet; } catch (e) { regionCells = null; }
    // in_region: el front lo usa para descontar del resumen solo las celdas
    // borradas que sí cuentan en el análisis.
    if (regionCells) result.forEach(r => { r.in_region = regionCells.has(r.cell_id); });
    const summary = {
      species: flatData.filter(r => Array.isArray(r?.cells) && r.cells.length > 0).length,
      occurrences: flatData.reduce((acc, r) => acc + (Number(r?.n_occ) || 0), 0),
      cells: regionCells ? result.filter(r => r.in_region).length : result.length,
    };

    return res.status(200).json({ data: result, summary });

  
    			      
  } 
  catch (error) {
    
    console.error('❌ Error en getOccOnMap:', error?.response?.data || error.message);
    return res.status(500).json({
      error: 'Error al procesar getOccOnMap',
      details: error?.response?.data || error.message
    });

  }
	

}

/**
 * Registros del target dentro de una celda (popup del mapa de Target, como el
 * de la v1): nombre, año y liga a la ficha. Resuelve los level_id del target
 * igual que getOccOnMap y pide a la fuente su /get-cell-occ con los mismos
 * filtros. Body: { grid_id, cell_id, source_id, array_splist, filters }
 */
exports.getCellOccurrences = async function(req, res) {
  debug("getCellOccurrences")

  const grid_id = Number(verb_utils.getParam(req, 'grid_id', 0))
  const cell_id = Number(verb_utils.getParam(req, 'cell_id', NaN))
  const source_id = verb_utils.getParam(req, 'source_id', 1)
  const array_splist = verb_utils.getParam(req, 'array_splist', [])
  const target_filters = buildTargetFilters(verb_utils.getParam(req, 'filters', null))

  const fuente = sourcesDict[source_id]
  if (!fuente) return res.status(400).json({ error: 'source_id inválido' })
  if (!grid_id || !Number.isFinite(cell_id) || !Array.isArray(array_splist) || array_splist.length === 0) {
    return res.status(400).json({ error: 'Se requieren grid_id, cell_id y array_splist' })
  }
  // /<prefijo>/get-data/<id> -> /<prefijo>/get-cell-occ (solo SNIB/GBIF lo tienen).
  const urlCell = String(fuente.url_data || '').replace(/\/get-data\/[^/]+$/, '/get-cell-occ')
  if (!urlCell || urlCell === fuente.url_data) {
    return res.status(400).json({ error: 'La fuente no tiene detalle de registros por celda' })
  }

  const axiosCfg = { headers: { 'Content-Type': 'application/json' } }
  try {
    const idArrays = await Promise.all(array_splist.map(async (item) => {
      const q = `${String(item.nivel || '').trim()} = ${String(item.valor || '').trim()}`
      const ids = []
      for (const row of await fetchAllVariableRows(fuente, q)) {
        const v = Array.isArray(row.level_id) ? row.level_id : [row.level_id]
        for (const id of v) if (id != null && !Number.isNaN(Number(id))) ids.push(Number(id))
      }
      return ids
    }))
    const levels_id = [...new Set(idArrays.flat())]
    if (levels_id.length === 0) return res.status(200).json({ cell_id, truncated: false, data: [] })

    const resp = await axios.post(urlCell, {
      grid_id, cell_id, levels_id,
      filter_names: target_filters.filter_names,
      filter_values: target_filters.filter_values,
    }, axiosCfg)
    return res.status(200).json(resp.data)
  } catch (error) {
    console.error('❌ Error en getCellOccurrences:', error?.response?.data || error.message)
    return res.status(500).json({ error: 'Error al obtener los registros de la celda' })
  }
}

/**
 * Todos los registros del target con coordenadas, para descargarlos en
 * GeoJSON/CSV desde el mapa de Resultados (como la versión estable). Recibe
 * target/target_filters/excluded_cells tal cual el payload de
 * getEpsScrRelation y devuelve solo los registros que caen en celdas de la
 * región fuera de las borradas, es decir, los mismos que cuentan en ni.
 * Las colecciones propias (terceros) no tienen registros individuales.
 * Body: { grid_id, target, target_filters, excluded_cells }
 */
exports.getTargetOccurrences = async function(req, res) {
  debug("getTargetOccurrences")

  const grid_id = Number(verb_utils.getParam(req, 'grid_id', 0))
  const target_body = verb_utils.getParam(req, 'target', [])
  const target_filters = buildTargetFilters(verb_utils.getParam(req, 'target_filters', null))
  const excluded_raw = verb_utils.getParam(req, 'excluded_cells', [])
  const excluded = new Set((Array.isArray(excluded_raw) ? excluded_raw : []).map(Number))

  const target = (Array.isArray(target_body) ? target_body : []).filter(i => i && i.id_source !== 'terceros')
  const terceros_omitidos = Array.isArray(target_body) && target.length < target_body.length
  if (!grid_id || target.length === 0) {
    return res.status(400).json({ error: 'Se requieren grid_id y target (de SNIB o GBIF)' })
  }

  const axiosCfg = { headers: { 'Content-Type': 'application/json' }, maxContentLength: Infinity, maxBodyLength: Infinity }
  try {
    const ids_array = await getSourceIds(target)
    let truncated = false
    let data = []
    for (const item of ids_array) {
      const fuente = sourcesDict[item.id_source]
      // /<prefijo>/get-data/<id> -> /<prefijo>/get-occ (solo SNIB/GBIF lo tienen).
      const urlOcc = String(fuente?.url_data || '').replace(/\/get-data\/[^/]+$/, '/get-occ')
      const levels_id = (item.id_array || []).map(Number).filter(Number.isFinite)
      if (!urlOcc || urlOcc === fuente?.url_data || levels_id.length === 0) continue
      const resp = await axios.post(urlOcc, {
        grid_id, levels_id,
        filter_names: target_filters.filter_names,
        filter_values: target_filters.filter_values,
      }, axiosCfg)
      truncated = truncated || !!resp.data?.truncated
      data = data.concat(resp.data?.data || [])
    }

    let regionCells = null
    try { regionCells = (await getGridLength(grid_id)).regionCellsSet } catch (e) { regionCells = null }
    data = data.filter(r => {
      const c = Number(r.celda)
      return !excluded.has(c) && (!regionCells || regionCells.has(c))
    })
    return res.status(200).json({ truncated, terceros_omitidos, data })
  } catch (error) {
    console.error('❌ Error en getTargetOccurrences:', error?.response?.data || error.message)
    return res.status(500).json({ error: 'Error al obtener los registros del target' })
  }
}

exports.getOccMapaAnalisisNicho = async function(req, res) {

	debug("getOccMapaAnalisisNicho")

	let grid_id = verb_utils.getParam(req, 'grid_id', 1)

	let array_splist_target = verb_utils.getParam(req, 'array_splist_target', [])

	let array_splist_covars = verb_utils.getParam(req, 'array_splist_covars', [])






}






exports.getCatArea = async function(req, res) {

	debug("getCatArea")

	let regionId = verb_utils.getParam(req, 'region_id', null)
	let sourceId = verb_utils.getParam(req, 'source_id', null)

	try {

		const config = {
	        headers: {
	            'Content-Type': 'application/json',
	        }
	    };

		const url = url_geojson
		console.log("url: " + url)

		const jsonData = await axios.get(url, config);
		// console.log(jsonData.data.data)

		let rows = jsonData.data.data;

		// Filtra las mallas a las que la fuente elegida (SNIB/GBIF/...) da cobertura,
		// según cat_taxon.available_grids de esa fuente (ej. SNIB solo cubre México).
		if (sourceId !== null) {
			const fuente = sourcesDict[sourceId];
			if (fuente && fuente.url_catvar) {
				try {
					const varsResp = await axios.get(fuente.url_catvar, config);
					const allowedGrids = new Set();
					(varsResp.data?.data || []).forEach(v => {
						(v.available_grids || []).forEach(g => allowedGrids.add(Number(g)));
					});
					if (allowedGrids.size > 0) {
						rows = rows.filter(item => allowedGrids.has(Number(item.grid_id)));
					}
				} catch (e) {
					console.error(`No se pudieron obtener available_grids para source_id=${sourceId}:`, e.message);
				}
			}
		}

		const regionMap = new Map();

		rows.forEach(item => {
		  
		  // const regions = item.footprint_region.split(";").map(r => r.trim());
		  const region = item.footprint_region;

		  const resolution = {grid_id: item.grid_id, resolution: item.resolution}

		  // regions.forEach(region => {

		    if (!regionMap.has(region)) {
		      regionMap.set(region, {
		        id: item.grid_id, // Primer ID encontrado
		        resolutions: new Set()
		      });
		    }

		    regionMap.get(region).resolutions.add(resolution);

		  // });

		});



		if (regionId === null) {
	    // Regiones disponibles con su ID
	    const regionList = Array.from(regionMap.entries()).map(([name, { id }]) => ({
	      id,
	      name
	    }));
	    
	    res.status(200).json({
	    	regions: regionList
	    })

	  } else {
	    // Buscar región por ID
	    const regionEntry = Array.from(regionMap.entries()).find(([, value]) => value.id === regionId);

	    if (!regionEntry) {
	      
	      res.status(200).json({
		    	error: "Región no encontrada para el ID proporcionado." 
		    })
	    }

	    const [name, { resolutions }] = regionEntry;

	    res.status(200).json({
	    	region: name,
	      resolutions: Array.from(resolutions)
	    })

	  }
  	
  	

	} 
	catch (error) {
	    console.error('Error en la petición:', error.response ? error.response.data : error.message);

    	return res.status(404).json({ 
	  		error: 'Error al llamar el servicio' 
	  	});

	}

}



// Función principal
function getRegionInfo(regionId = null) {
  
  if (regionId === null) {
    // Regiones disponibles con su ID
    const regionList = Array.from(regionMap.entries()).map(([name, { id }]) => ({
      id,
      name
    }));
    return { regions: regionList };
  } else {
    // Buscar región por ID
    const regionEntry = Array.from(regionMap.entries()).find(([, value]) => value.id === regionId);
    if (!regionEntry) {
      return { error: "Región no encontrada para el ID proporcionado." };
    }

    const [name, { resolutions }] = regionEntry;
    return {
      region: name,
      resolutions: Array.from(resolutions)
    };
  }
}


exports.getGeoJsonbyGridid = async function(req, res) {

	debug("getGeoJsonbyGridid")

	let grid_id = verb_utils.getParam(req, 'grid_id', 1)

	try {

		const config = {
	        headers: {
	            'Content-Type': 'application/json',
	        }
	    };

		const url = url_geojson+grid_id
		console.log("url: " + url)

		const response = await axios.get(url, config);
  	
  	res.status(200).json({
			geo_json: response.data.json
		})
  	

	} 
	catch (error) {
	    console.error('Error en la petición:', error.response ? error.response.data : error.message);

    	return res.status(404).json({ 
	  		error: 'Error al llamar el servicio' 
	  	});

	}

}


exports.get_EpsScrRelation = async function(req, res) {
  debug("get_EpsScrRelation");

  const grid_id     = verb_utils.getParam(req, 'grid_id', 1);
  const min_occ     = verb_utils.getParam(req, 'min_occ', 5);
  const target_body = verb_utils.getParam(req, 'target', {});
  const covars_body = verb_utils.getParam(req, 'covars', {});
  // Opciones del análisis (sección Covariables del front):
  // - min_nj: descarta covariables presentes en menos de min_nj celdas de la
  //   región (0 = sin filtro).
  // - apriori / mapa_prob: el score por celda del mapa se calcula como en la
  //   v1 (suma de scores log + ln(ni/(n-ni)); con mapa_prob, además logística).
  const min_nj      = Math.max(0, parseInt(verb_utils.getParam(req, 'min_nj', 0), 10) || 0);
  const apriori     = verb_utils.getParam(req, 'apriori', false) === true;
  const mapa_prob   = verb_utils.getParam(req, 'mapa_prob', false) === true;
  // Validación cruzada (k-fold) del modelo: número de iteraciones; 0 = sin validación.
  const validation_iterations = Math.max(0, Math.min(10, parseInt(verb_utils.getParam(req, 'validation_iterations', 0), 10) || 0));
  // Filtros del target (fecha, sin fecha, fósiles): solo aplican al target.
  const target_filters = buildTargetFilters(verb_utils.getParam(req, 'target_filters', null));
  // Celdas que el usuario borró del mapa de Target: se quitan de la región
  // (target, covariables, n y mapa), como si no fueran parte del área de estudio.
  const excluded_cells = (Array.isArray(verb_utils.getParam(req, 'excluded_cells', []))
    ? verb_utils.getParam(req, 'excluded_cells', []) : [])
    .map(Number).filter(Number.isFinite);

  debug("grid_id: " + grid_id);
  debug("min_occ: " + min_occ);
  debug("min_nj: " + min_nj + " apriori: " + apriori + " mapa_prob: " + mapa_prob);
  debug(target_body);
  debug(covars_body);



  // Las colecciones propias ("Mis datos") se resuelven aparte, en proceso
  // contra occ_terceros (ver getThirdPartyCellsData), en vez de vía el
  // sourcesDict genérico basado en HTTP — porque son datos privados por
  // usuario y ese pipeline no propaga autenticación.
  const isTercero = (item) => item && item.id_source === 'terceros';
  const target_catalog = (Array.isArray(target_body) ? target_body : []).filter(i => !isTercero(i));
  const target_terceros = (Array.isArray(target_body) ? target_body : []).filter(isTercero);
  const covars_catalog = (Array.isArray(covars_body) ? covars_body : []).filter(i => !isTercero(i));
  const covars_terceros = (Array.isArray(covars_body) ? covars_body : []).filter(isTercero);

  try {
    const grid = await getGridLength(grid_id);   // #celdas del grid + set de celdas válidas
    const regionCellsSet = grid.regionCellsSet;
    let n = grid.n;
    if (excluded_cells.length && regionCellsSet) {
      let removed = 0;
      for (const c of excluded_cells) if (regionCellsSet.delete(c)) removed++;
      n = n - removed;
      debug("excluded_cells: " + excluded_cells.length + " (en región: " + removed + ") n: " + n);
    }
    const target_ids_array  = await getSourceIds(target_catalog);
    const covars_ids_array  = await getSourceIds(covars_catalog);
    const targetCells_data  = [
      ...(await getDataInterccion(target_ids_array, grid_id, target_filters)),
      ...(await getThirdPartyCellsData(target_terceros, grid_id, req.authUser)),
    ];
    const covarsCells_data  = [
      ...(await getDataInterccion(covars_ids_array, grid_id)),
      ...(await getThirdPartyCellsData(covars_terceros, grid_id, req.authUser)),
    ];

    // Filter each entity's cells to only those in the analysis region.
    // Bulk entities (e.g. clase=Mammalia) can return cells outside Mexico;
    // keeping them makes nj > n which forces epsilon = 0 in the 2x2 table.
    const filterToRegion = (cells) => {
      if (!regionCellsSet || !Array.isArray(cells)) return cells;
      return cells.filter(c => regionCellsSet.has(c));
    };
    for (const obj of [...targetCells_data, ...covarsCells_data]) {
      if (Array.isArray(obj.data)) {
        for (const item of obj.data) {
          if (Array.isArray(item.cells)) item.cells = filterToRegion(item.cells);
        }
      }
    }

    debug("n: " + n);
    // debug(target_ids_array);
    debug(covars_ids_array);
    // debug(targetCells_data);
    debug(covarsCells_data);


    const resultados = [];
    const acumuladosPorCelda = Object.create(null);
    const covarCellsUsed = Object.create(null); // "<id_source>:<id_covars>" -> Set de celdas

    // Score de la celda = SUMA de ln(score) de las covariables presentes en
    // ella, como la versión estable (antes: promedio de un score acotado
    // tanh(0.5·ln), que cambiaba la escala del mapa y de los deciles).
    const USE_BOUNDED_FOR_MAP = false;

    // Helpers
    const toSet = arr => new Set(Array.isArray(arr) ? arr : []);
    const intersectSets = (A, B) => {
      const out = [];
      // itera sobre el set más pequeño
      const [small, large] = (A.size <= B.size) ? [A, B] : [B, A];
      for (const v of small) if (large.has(v)) out.push(v);
      return out; // array de celdas únicas en la intersección
    };

    // console.log(targetCells_data)

    // Precalcula el Set de celdas de cada covariable UNA sola vez: antes se
    // reconstruía en cada iteración del target dentro del loop anidado (una vez
    // por cada par target×covar en vez de una vez por covariable).
    const covarItems = [];
    for (const obj2 of covarsCells_data) {
      for (const item2 of obj2.data) {
        const covarCellsSet = toSet(item2.cells);
        // Sin celdas en la región no aporta nada (y su score con nj = 0 sería engañoso).
        if (covarCellsSet.size === 0 || covarCellsSet.size < min_nj) continue;
        covarItems.push({
          obj2,
          item2,
          id_covars: item2.level_id,
          covarCellsSet,
          nj_unique: covarCellsSet.size
        });
      }
    }

    for (const obj1 of targetCells_data) {
      for (const item1 of obj1.data) {

      	// console.log(item1)

        // Celdas únicas para el target
        const targetCellsSet = toSet(item1.cells);
        const id_target = item1.level_id;
        const ni_unique = targetCellsSet.size; // # de celdas donde aparece el target

        for (const { obj2, item2, id_covars, covarCellsSet, nj_unique } of covarItems) {

          	// console.log(item2)

            // misma variable → saltar
            if (id_target === id_covars) continue;

            // Intersección por CELDAS ÚNICAS (coocurrencias por celda, no por ocurrencia)
            const interCells = intersectSets(targetCellsSet, covarCellsSet);
            const nij_unique = interCells.length;

            // Como la versión estable: TODOS los pares cuentan, también los de
            // nij = 0 (evidencia negativa). El único mínimo es sobre nj
            // (min_nj, arriba). Antes aquí se descartaba nij < min_occ, que
            // quitaba la evidencia negativa del mapa y de los deciles.

            // === Métricas de la versión estable (alpha = 1/n) ===
            const alpha = 1 / n;
            const epsilon = verb_utils.epsilonV1(nj_unique, nij_unique, ni_unique, n, alpha);
            const score_log = verb_utils.scoreV1(nj_unique, nij_unique, ni_unique, n, alpha);

            // Celdas de la covariable, para el detalle por celda del mapa
            // (getEpsScrCellDetail): qué covariables caen en cada celda.
            covarCellsUsed[`${obj2.id_source}:${id_covars}`] = covarCellsSet;

            // Para la tabla: guardo los valores por par (target, covar)
            resultados.push({
              idsource_target: obj1.id_source,
              metadata_target: item1.metadata,
              idsource_covars: obj2.id_source,
              metadata_covars: item2.metadata,
              id_target,
              id_covars,
              num_nij: nij_unique, // celdas únicas compartidas
              ni: ni_unique,
              nj: nj_unique,
              n,
              epsilon,
              score: score_log
            });

            // Para el mapa: el score del par se suma en TODAS las celdas de la
            // covariable dentro de la región (no solo donde coincide con el
            // target), igual que la v1: así el mapa estima la presencia del
            // target en toda la región a partir de sus covariables. Cada par
            // (target, covar) se visita una sola vez, así que no se repite.
            for (const cell of covarCellsSet) {
              if (!acumuladosPorCelda[cell]) {
                // acumuladosPorCelda[cell] = { cell, total_epsilon: 0, total_score: 0, k: 0 };
                acumuladosPorCelda[cell] = { cell, total_score: 0, k: 0, total_score_log: 0 };
              }
              // acumuladosPorCelda[cell].total_epsilon += epsilon;
              acumuladosPorCelda[cell].total_score   += score_log;
              acumuladosPorCelda[cell].total_score_log += score_log;
              acumuladosPorCelda[cell].k += 1;
            }
        }
      }
    }

    // Para el mapa: dejamos la estructura actual (total_score + k)
    const resumenPorCelda = Object.values(acumuladosPorCelda);

    // A priori / mapa de probabilidad (igual que processDataForScoreCell de la
    // v1): score de la celda = suma de scores log + ln(ni/(n-ni)), con ni las
    // celdas del target (unión de todos sus elementos). Con mapa_prob se pasa
    // por la logística. Las celdas de la región sin coocurrencias reciben solo
    // el a priori, como en la v1.
    const useApriori = apriori || mapa_prob;
    // Parámetros del cálculo del mapa, para explicar cada celda en el detalle.
    const analysisMeta = { apriori, mapa_prob, use_bounded: !useApriori && USE_BOUNDED_FOR_MAP, val_apriori: null, ni_total: null, n };
    if (useApriori) {
      const targetUnion = new Set();
      for (const obj1 of targetCells_data) {
        for (const item1 of (obj1.data || [])) {
          for (const cell of (item1.cells || [])) targetUnion.add(cell);
        }
      }
      const ni_total = targetUnion.size;
      const val_apriori = (ni_total > 0 && ni_total < n) ? Math.log(ni_total / (n - ni_total)) : 0;
      debug("ni_total: " + ni_total + " val_apriori: " + val_apriori);
      analysisMeta.val_apriori = val_apriori;
      analysisMeta.ni_total = ni_total;

      const toFinal = (scoreLog) => {
        const v = scoreLog + val_apriori;
        if (!mapa_prob) return v;
        if (v <= -700) return 0;
        if (v >= 700) return 1;
        return Math.exp(v) / (1 + Math.exp(v));
      };
      for (const o of resumenPorCelda) {
        o.total_score = toFinal(o.total_score_log);
      }
      if (regionCellsSet) {
        const empty = toFinal(0);
        for (const cell of regionCellsSet) {
          if (!acumuladosPorCelda[cell]) resumenPorCelda.push({ cell, total_score: empty, k: 0 });
        }
      }
    }
    resumenPorCelda.forEach(o => { delete o.total_score_log; });

    // Ordena tabla por magnitud de epsilon (o por score)
    const resp_ordenado = resultados.sort((a, b) => Math.abs(b.epsilon) - Math.abs(a.epsilon));

    // === NUEVO: cálculo de deciles del score por celda ===
    let scoreDeciles = [];

    if (resumenPorCelda.length) {
      // 1) score por celda = total_score / k
      const cellsWithScore = resumenPorCelda
        .map(o => {
          const total = o.total_score ?? 0;
          const k     = o.k ?? 1;
          // Con a priori / probabilidad el valor de la celda ya es el final
          // (no un acumulado a promediar).
          // Como la versión estable: el score de la celda es la suma (no el promedio).
          const score_cell = total;
          return {
            cell: o.cell,
            score_cell
          };
        })
        .filter(o => !Number.isNaN(o.score_cell));

      if (cellsWithScore.length) {
        // 2) Ordenamos por score ascendente para crear deciles
        const sorted = cellsWithScore.slice().sort((a, b) => a.score_cell - b.score_cell);
        const m = sorted.length;

        // 3) Agregadores por decil (1..10)
        const decAgg = Array.from({ length: 10 }, () => ({ sum: 0, count: 0 }));

        sorted.forEach((row, idx) => {
          // idx: 0..m-1 → decIndex: 0..9
          const decIndex = Math.min(9, Math.floor((idx * 10) / m));
          decAgg[decIndex].sum   += row.score_cell;
          decAgg[decIndex].count += 1;
        });

        // 4) Promedio por decil
        scoreDeciles = decAgg
          .map((agg, index) => {
            const decil = index + 1; // 1..10 (1 = scores más bajos, 10 = más altos)
            const avg   = agg.count ? (agg.sum / agg.count) : 0;
            return {
              decil,
              avg_score_cell: avg,
              cell_count: agg.count
            };
          })
          // Si quieres, puedes filtrar deciles vacíos:
          .filter(d => d.cell_count > 0);

        // Opcional: si quieres devolver del 10 al 1 ya ordenado:
        scoreDeciles.sort((a, b) => b.decil - a.decil);
      }
    }
    // === FIN NUEVO ===

    // Guarda en Redis (si lo estás usando)
    const id = uuidv4();
    await redis_client.set(id + "_EpsScrpRel", JSON.stringify(resp_ordenado), { EX: 15 * 60 });
    await redis_client.set(id + "_EpsScrCell", JSON.stringify(resumenPorCelda), { EX: 15 * 60 });
    const covCellsJson = {};
    for (const [k, set] of Object.entries(covarCellsUsed)) covCellsJson[k] = [...set];
    await redis_client.set(id + "_EpsScrCovCells", JSON.stringify(covCellsJson), { EX: 15 * 60 });
    await redis_client.set(id + "_EpsScrMeta", JSON.stringify(analysisMeta), { EX: 15 * 60 });

    // Validación: se calcula sobre los mismos datos ya cargados (sin volver a
    // consultar las fuentes) y queda en Redis para getEpsScrValidation.
    let validation = null;
    const targetIds = new Set(targetCells_data.flatMap(o => (o.data || []).map(it => String(it.level_id))));
    if (validation_iterations >= 2) {
      const t0 = Date.now();
      validation = runValidation({
        targetItems: targetCells_data.flatMap(o => (o.data || []).map(it => ({ cells: Array.isArray(it.cells) ? it.cells : [] }))),
        // Sin el propio target como covariable (el análisis principal también
        // salta ese par): si no, cada celda de prueba recibiría el aporte del
        // target, que por definición está en ella.
        covarItems: covarItems
          .filter(c => !targetIds.has(String(c.id_covars)))
          .map(c => ({ key: `${c.obj2.id_source}:${c.id_covars}`, cells: c.covarCellsSet })),
        regionCells: regionCellsSet || new Set(),
        n,
        iterations: validation_iterations,
        min_occ: 0, // como el análisis: sin corte por nij
        min_nj,
        useApriori,
        mapaProb: mapa_prob,
      });
      debug(`validación (${validation_iterations} iteraciones) en ${Date.now() - t0} ms`);
    } else {
      // Sin validación: recall con el modelo completo, como la versión estable
      // (línea de recall sobre los deciles aunque no se active la validación).
      const targetRegion = new Set();
      for (const o of targetCells_data) for (const it of (o.data || [])) for (const c of (it.cells || [])) targetRegion.add(c);
      validation = fullModelRecall(targetRegion, new Map(resumenPorCelda.map(o => [Number(o.cell), o.total_score])));
    }
    await redis_client.set(id + "_EpsScrValidation", JSON.stringify(validation), { EX: 15 * 60 });

    // Historial de análisis: solo si hay un usuario autenticado (req.authUser,
    // adjuntado por el middleware attachAuthUser). Un análisis anónimo sigue
    // funcionando igual que antes, simplemente no se persiste su config.
    if (req.authUser) {
      // meta: info legible (fuente/región/resolución) que arma el frontend en
      // el momento de ejecutar, para que el historial sea entendible sin tener
      // que decodificar el payload crudo. Se guarda aparte, no forma parte del
      // payload que se reenvía tal cual al re-ejecutar.
      const { sessionid, meta, ...analysisPayload } = req.body || {};
      usersDb.none(
        'INSERT INTO analisis_historial (userid, uuid_redis, grid_id, min_occ, payload, meta) VALUES ($1, $2, $3, $4, $5, $6)',
        [req.authUser.userid, id, grid_id, min_occ, analysisPayload, meta || null]
      ).catch(err => debug('No se pudo guardar historial de análisis: ' + (err.message || err)));
    }

    // === NUEVO: devolvemos también scoreDeciles ===
    res.status(200).json({
      EpsScrpRel: resp_ordenado,     // tabla de pares target-covar
      EpsScrCell: resumenPorCelda,   // score acumulado por celda
      scoreDeciles,                  // ⬅️ promedio de score por celda en cada decil
      validation,                    // recall por decil (null sin validación)
      uuid: id
    });

  } catch (error) {
    console.error('Error en la petición:', error?.response ? error.response.data : error.message);
    res.status(500).json({ error: 'get_EpsScrRelation failed' });
  }
};


/**
 * Lista el historial de configuraciones de análisis del usuario autenticado
 * (req.authUser, resuelto por el middleware requireAuthUser). Solo se guarda
 * el payload de entrada, no el resultado (que expira en Redis a los 15 min).
 */
exports.get_analysis_history = async function(req, res) {
  debug("get_analysis_history");

  try {
    const rows = await usersDb.any(
      'SELECT id, uuid_redis, grid_id, min_occ, payload, meta, fecha_creacion FROM analisis_historial WHERE userid = $1 ORDER BY fecha_creacion DESC LIMIT 50',
      [req.authUser.userid]
    );
    res.status(200).json({ status: 0, data: rows });
  } catch (error) {
    debug(error);
    res.status(500).json({ status: 1, message: 'No se pudo obtener el historial de análisis' });
  }
};


/**
 * Borra una fila del historial de análisis, validando que pertenezca al
 * usuario autenticado (nunca se confía en un userid mandado por el cliente).
 */
exports.delete_analysis_history = async function(req, res) {
  debug("delete_analysis_history");

  const id = verb_utils.getParam(req, 'id');

  if (!id) {
    return res.status(400).json({ status: 1, message: 'Falta el id a eliminar' });
  }

  try {
    const result = await usersDb.result(
      'DELETE FROM analisis_historial WHERE id = $1 AND userid = $2',
      [id, req.authUser.userid]
    );

    if (result.rowCount === 0) {
      return res.status(404).json({ status: 1, message: 'No encontrado' });
    }

    res.status(200).json({ status: 0, message: 'ok' });
  } catch (error) {
    debug(error);
    res.status(500).json({ status: 1, message: 'No se pudo eliminar el registro' });
  }
};



// En tu controlador de nicho (mismo archivo donde está get_EpsScrRelation)
/**
 * Tabla por deciles, como la versión estable (processDataForScoreDecilTable +
 * getPercentageOccPerDecil): las CELDAS del mapa se ordenan por su score y se
 * parten en 10 deciles (mismo reparto que scoreDeciles); para el decil pedido
 * se listan las covariables presentes en sus celdas con:
 *   njd        celdas de la covariable dentro del decil
 *   cobertura  njd / nj · 100  (qué parte de la covariable cae en el decil)
 *   ocupacion  njd / celdas del decil · 100  (qué parte del decil ocupa)
 * Body: { uuid, decile }.
 */
exports.get_EpsScrRelationDecile = async function(req, res) {
  debug("get_EpsScrRelationDecile");

  const uuid   = verb_utils.getParam(req, 'uuid', null);
  const decile = parseInt(verb_utils.getParam(req, 'decile', 10), 10);

  if (!uuid) {
    return res.status(400).json({ error: 'Falta uuid' });
  }
  if (Number.isNaN(decile) || decile < 1 || decile > 10) {
    return res.status(400).json({ error: 'Decil inválido (1–10)' });
  }

  try {
    const [relRaw, cellRaw, covRaw] = await Promise.all([
      redis_client.get(uuid + "_EpsScrpRel"),
      redis_client.get(uuid + "_EpsScrCell"),
      redis_client.get(uuid + "_EpsScrCovCells"),
    ]);
    if (!relRaw || !cellRaw || !covRaw) {
      return res.status(404).json({ error: 'El análisis expiró; vuelve a ejecutarlo.' });
    }
    const rel = JSON.parse(relRaw);
    const cells = JSON.parse(cellRaw)
      .filter(c => Number.isFinite(Number(c.total_score)))
      .sort((a, b) => Number(a.total_score) - Number(b.total_score));
    const covCells = JSON.parse(covRaw);

    // Mismo reparto que scoreDeciles: índice ascendente → decil 1..10.
    const m = cells.length;
    const decileCells = new Set();
    let minVal = null, maxVal = null;
    cells.forEach((c, idx) => {
      const d = Math.min(9, Math.floor((idx * 10) / m)) + 1;
      if (d !== decile) return;
      decileCells.add(Number(c.cell));
      const v = Number(c.total_score);
      if (minVal === null || v < minVal) minVal = v;
      if (maxVal === null || v > maxVal) maxVal = v;
    });
    const nDecile = decileCells.size;

    const rows = [];
    for (const r of rel) {
      const list = covCells[`${r.idsource_covars}:${r.id_covars}`];
      if (!list || !nDecile) continue;
      let njd = 0;
      for (const c of list) if (decileCells.has(Number(c))) njd++;
      if (!njd) continue;
      rows.push({
        ...r,
        decil: decile,
        njd,
        cobertura: r.nj > 0 ? (njd / r.nj) * 100 : 0,
        ocupacion: (njd / nDecile) * 100,
      });
    }
    rows.sort((a, b) => b.epsilon - a.epsilon);

    return res.json({ uuid, decile, min: minVal, max: maxVal, decile_cells: nDecile, count: rows.length, rows });

  } catch (err) {
    console.error('get_EpsScrRelationDecile error:', err);
    return res.status(500).json({ error: 'get_EpsScrRelationDecile failed' });
  }
};





exports.get_freq_byrange = async function(req, res) {

	debug("get_freq_byrange")

	let uuid = verb_utils.getParam(req, 'uuid', null)
	let num_buckets = parseInt(verb_utils.getParam(req, 'num_buckets', 20), 10)
	
	try {
		if (!uuid) {
			return res.status(400).json({ error: 'uuid requerido' });
		}
		if (Number.isNaN(num_buckets) || num_buckets < 1) {
			num_buckets = 20;
		}

		const data = await redis_client.get(uuid + "_EpsScrpRel");
  	if (!data) {
  		return res.status(404).json({ 
	  		error: 'Dato no encontrado o expirado' 
	  	});
  	}

  	let data_json = JSON.parse(data)
  	// console.log(data)

  	var min_eps = d3.min(data_json.map(function(d) {return parseFloat(d.epsilon);}));
    debug("min_eps: " + min_eps)

    var max_eps = d3.max(data_json.map(function(d) {return parseFloat(d.epsilon);}));
    debug("max_eps: " + max_eps)

    var min_scr = d3.min(data_json.map(function(d) {return parseFloat(d.score);}));
    debug("min_scr: " + min_scr)

    var max_scr = d3.max(data_json.map(function(d) {return parseFloat(d.score);}));
    debug("max_scr: " + max_scr)

    var beans = d3.range(1,num_buckets+1,1);
    var epsRange = d3.scaleQuantile().domain([min_eps, max_eps]).range(beans);
    var scrRange = d3.scaleQuantile().domain([min_scr, max_scr]).range(beans);

    var cross_species = crossfilter(data_json)
    cross_species.groupAll();

    var eps_dimension = cross_species.dimension(function(d) { return parseFloat(d.epsilon); });
    var scr_dimension = cross_species.dimension(function(d) { return parseFloat(d.score); });

    var groupByEpsilon = eps_dimension.group(function(d){
      return epsRange(d)
    });
    
    var groupByScore = scr_dimension.group(function(d){
      return scrRange(d)
    });
    
    var data_eps = groupByEpsilon.top(Infinity);
    data_eps.sort(verb_utils.compare);
    
    var data_scr = groupByScore.top(Infinity);
    data_scr.sort(verb_utils.compare);
    
		res.status(200).json({
			epsilon: data_eps,
			epsilon_quatiles: epsRange.quantiles(),
			score: data_scr,
			score_quatiles: scrRange.quantiles(),
			uuid: uuid
		})

	} 
	catch (error) {
	    console.error('Error en la petición get_freq_byrange:', error && error.response ? error.response.data : error.message);
	    if (!res.headersSent) {
	    	return res.status(500).json({ error: 'get_freq_byrange failed' });
	    }
	}
	
  	
}


/**
 * Detalle de una celda del mapa de Resultados (popup, como el de la v1): valor
 * de la celda en el mapa, a priori / probabilidad si se usaron, y las
 * covariables presentes en la celda con su score. Lee lo que getEpsScrRelation
 * dejó en Redis (expira a los 15 min). Body: { uuid, cell_id }
 */
/** Resultado de la validación de un análisis (recall por decil), si se pidió. */
exports.get_EpsScrValidation = async function(req, res) {
  const uuid = verb_utils.getParam(req, 'uuid');
  if (!uuid) return res.status(400).json({ error: 'uuid requerido' });
  try {
    const raw = await redis_client.get(uuid + "_EpsScrValidation");
    if (!raw) return res.status(404).json({ error: 'Sin validación para este análisis (no se pidió o ya expiró).' });
    return res.status(200).json(JSON.parse(raw));
  } catch (error) {
    console.error('Error en get_EpsScrValidation:', error.message);
    return res.status(500).json({ error: 'get_EpsScrValidation failed' });
  }
};

exports.get_EpsScrCellDetail = async function(req, res) {
  debug("get_EpsScrCellDetail");
  const uuid = verb_utils.getParam(req, 'uuid');
  const cell_id = Number(verb_utils.getParam(req, 'cell_id', NaN));
  if (!uuid || !Number.isFinite(cell_id)) {
    return res.status(400).json({ error: 'uuid y cell_id requeridos' });
  }
  try {
    const [relRaw, cellRaw, covRaw, metaRaw] = await Promise.all([
      redis_client.get(uuid + "_EpsScrpRel"),
      redis_client.get(uuid + "_EpsScrCell"),
      redis_client.get(uuid + "_EpsScrCovCells"),
      redis_client.get(uuid + "_EpsScrMeta"),
    ]);
    if (!relRaw || !cellRaw || !covRaw) {
      return res.status(404).json({ error: 'El análisis expiró; vuelve a ejecutarlo para ver el detalle por celda.' });
    }
    const rel = JSON.parse(relRaw);
    const cellRow = JSON.parse(cellRaw).find(c => Number(c.cell) === cell_id) || null;
    const covCells = JSON.parse(covRaw);
    const meta = metaRaw ? JSON.parse(metaRaw) : { apriori: false, mapa_prob: false, use_bounded: true };

    const hasCell = Object.create(null);
    const inCell = (key) => {
      if (!(key in hasCell)) hasCell[key] = new Set(covCells[key] || []).has(cell_id);
      return hasCell[key];
    };

    const covariables = [];
    for (const r of rel) {
      if (!inCell(`${r.idsource_covars}:${r.id_covars}`)) continue;
      // Aporte al valor de la celda en el mapa: el ln(score) del par (la
      // celda suma los de todas sus covariables, como la versión estable).
      const aporte = r.score;
      covariables.push({
        idsource_covars: r.idsource_covars,
        id_covars: r.id_covars,
        metadata_covars: r.metadata_covars,
        metadata_target: r.metadata_target,
        score: r.score,
        epsilon: r.epsilon,
        nij: r.num_nij,
        nj: r.nj,
        aporte,
      });
    }
    covariables.sort((a, b) => b.score - a.score);

    const suma_scores = covariables.reduce((acc, c) => acc + (Number(c.score) || 0), 0);
    let probabilidad = null;
    if (meta.mapa_prob) {
      const v = suma_scores + (meta.val_apriori || 0);
      probabilidad = v <= -700 ? 0 : v >= 700 ? 1 : Math.exp(v) / (1 + Math.exp(v));
    }

    return res.status(200).json({
      cell_id,
      valor_mapa: cellRow ? cellRow.total_score : null,
      apriori: meta.apriori || meta.mapa_prob ? meta.val_apriori : null,
      mapa_prob: !!meta.mapa_prob,
      probabilidad,
      suma_scores,
      positivas: covariables.filter(c => c.score >= 0).length,
      negativas: covariables.filter(c => c.score < 0).length,
      covariables,
    });
  } catch (error) {
    console.error('Error en get_EpsScrCellDetail:', error.message);
    return res.status(500).json({ error: 'get_EpsScrCellDetail failed' });
  }
};


exports.get_EpsScr_bycell = async function(req, res) {

  debug("get_EpsScr_bycell");

  const uuid = verb_utils.getParam(req, 'uuid');
  const num_buckets = verb_utils.getParam(req, 'num_buckets', 20);

  try {

    if (!uuid) {
      return res.status(400).json({ error: 'uuid requerido' });
    }

    const data = await redis_client.get(uuid + "_EpsScrCell");
    if (!data) {
      return res.status(404).json({
        error: 'Dato no encontrado o expirado'
      });
    }

    const data_json = JSON.parse(data);

    // ---- calcular histogramas por total_score ----
    const scores = data_json.map(d => parseFloat(d.total_score));

    const min_scr = d3.min(scores);
    debug("min_scr: " + min_scr);

    const max_scr = d3.max(scores);
    debug("max_scr: " + max_scr);

    const beans = d3.range(1, num_buckets + 1, 1);
    const scrRange = d3.scaleQuantile()
                       .domain([min_scr, max_scr])
                       .range(beans);

    const cross_species = crossfilter(data_json);
    cross_species.groupAll();

    const scr_dimension = cross_species.dimension(d => parseFloat(d.total_score));

    const groupByScore = scr_dimension.group(d => scrRange(d));
    let data_scr = groupByScore.top(Infinity);
    data_scr.sort(verb_utils.compare);

    const score_quatiles = scrRange.quantiles ? scrRange.quantiles() : [];

    // ✅ ÚNICA respuesta
    return res.status(200).json({
      score: data_scr,
      score_quatiles,
      uuid
    });

  } catch (error) {
    console.error('Error en la petición get_EpsScr_bycell:',
      error && error.response ? error.response.data : error.message
    );

    // Evitar "Cannot set headers after they are sent to the client"
    if (!res.headersSent) {
      return res.status(500).json({ error: 'get_EpsScr_bycell failed' });
    }
    // si ya se enviaron headers, solo logueamos
  }
};



// Funciones de apoyo para la ejecución de los servicios publicos

/**
 * Todas las filas de /variables de una fuente para un query, paginando de
 * query_limit en query_limit. Antes se hacía UNA sola petición con
 * limit = query_limit (1000 en SNIB/GBIF, 500 en DEM): un grupo grande como
 * clase = Mammalia (2,268 especies) se quedaba en las primeras 1,000 sin aviso.
 * maxRows (opcional) acota el total.
 */
async function fetchAllVariableRows(fuente, q, maxRows = Infinity) {
  const pageSize = fuente.query_limit || 1000;
  const cfg = { headers: { 'Content-Type': 'application/json' } };
  const rows = [];
  for (let offset = 0; rows.length < maxRows; offset += pageSize) {
    const limit = Math.min(pageSize, maxRows - rows.length);
    const resp = await axios.post(fuente.url_variables, { q, offset, limit }, cfg);
    const page = resp.data?.data || [];
    rows.push(...page);
    if (page.length < limit) break;
    if (offset > 200 * pageSize) { debug('fetchAllVariableRows: corte de seguridad en ' + rows.length + ' filas'); break; }
  }
  return rows;
}


/**
 * Filtros del target (sección Target del front) -> filter_names/filter_values
 * del get-data de cada fuente (SNIB/GBIF). Solo se mandan los que cambian el
 * resultado: sin filtros, la fuente usa sus celdas precalculadas.
 *   { fecha_inicio, fecha_fin, sin_fecha (incluir sin fecha), fosil (incluir fósiles) }
 */
function buildTargetFilters(f) {
  const out = { filter_names: [], filter_values: [] };
  if (!f || typeof f !== 'object') return out;
  const add = (name, value) => { out.filter_names.push(name); out.filter_values.push(value); };
  const year = (v) => {
    const n = parseInt(v, 10);
    return Number.isInteger(n) ? n : null;
  };
  if (f.fosil === false) add('in_fosil', false);
  if (f.sin_fecha === false) add('in_sin_fecha', false);
  if (year(f.fecha_inicio) !== null) add('fecha_inicio', year(f.fecha_inicio));
  if (year(f.fecha_fin) !== null) add('fecha_fin', year(f.fecha_fin));
  return out;
}

async function getSourceIds(body_request){

	debug("getSourceIds")

	let source_ids_array = []
	const config = {
	        headers: {
	            'Content-Type': 'application/json',
	        }
	    };


	for (const item of body_request) {
    	// console.log(item)
    	
    	let temp_response = {}
    	temp_response.id_source = item.id_source

    	let fuente = sourcesDict[item.id_source];
    	debug({ q: item.q, limit: item.limit })

    	try {

    		// responde los ids dado el query (todas las páginas, hasta item.limit)
	      	const maxRows = Number(item.limit) > 0 ? Number(item.limit) : Infinity;
	      	let response_fullbody = await fetchAllVariableRows(fuente, item.q, maxRows)
	      	// console.log(temp_response)

	      	// agrupa los ids resultantes en un solo array, sin duplicados
	      	// (si el buscador de una fuente devuelve level_id repetidos entre
	      	// resultados distintos, aquí quedarían sin filtrar antes de pasar
	      	// a getDataInterccion)
	      	const ids_array = [...new Set(response_fullbody.map(function(item){
				return item.level_id
			}).flat())]
			// console.log(ids_array)

			// const data_target = response_fullbody.map(function(item){
			// 	return {level_id:item.level_id, metadata: item.datos}
			// })
			// console.log(data_target)


			temp_response.id_array = ids_array
			// temp_response.metadata = data_target
			
	      	source_ids_array.push(temp_response)
	      			      
	    } 
	    catch (error) {
	      	console.error(`❌ Error enviando a ${fuente.url_variables}:`, error.message);
	    }

    }

    return source_ids_array

}

async function getDataInterccion(ids_array, grid_id, filters = null){

	debug("getDataInterccion")

	const config = {
	        headers: {
	            'Content-Type': 'application/json',
	        }
	    };

	let response_cells_array = []

	for (const item of ids_array) {

		let temp_response = {}
    	temp_response.id_source = item.id_source

    	let fuente = sourcesDict[item.id_source];
    	const body = {
		    grid_id: grid_id,
		    levels_id: item.id_array,
		    filter_names: filters ? filters.filter_names : [],
    		filter_values: filters ? filters.filter_values : []
	    };

	    debug(body)

		try {

	      	const response = await axios.post(fuente.url_data, body, config);
	      	// console.log(response.data)
	      	temp_response.data = response.data
	      	// console.log(temp_response)

	      	response_cells_array.push(temp_response)
	      			      
	    } 
	    catch (error) {
	      	console.error(`❌ Error enviando a ${fuente.url_variables}:`, error.message);
	    }


	} 

	return response_cells_array       

}


/**
 * Equivalente a getDataInterccion pero para colecciones propias ("Mis datos"),
 * resueltas en proceso contra occ_terceros en vez de llamar a un sourcesDict
 * externo — así no hace falta exponerlas como fuente pública/no autenticada
 * en mdf_data_sources, y la verificación de dueño (userid) queda garantizada
 * aquí mismo con la sesión ya resuelta por el middleware attachAuthUser.
 * items: RelationQuery[] con id_source === 'terceros' e id_data = id de
 * lista_carga_terceros. authUser: req.authUser (null si no hay sesión).
 */
async function getThirdPartyCellsData(items, grid_id, authUser) {
  debug("getThirdPartyCellsData");

  const response_cells_array = [];
  if (!authUser || !Array.isArray(items) || items.length === 0) return response_cells_array;

  for (const item of items) {
    try {
      const result = await getCellsForOwnedCollection(item.id_data, grid_id, authUser.userid);
      if (!result || !result.column) continue; // no es dueño, no existe, o malla no soportada

      // Contexto de lo que el usuario subió (taxonomía, nombre común, etc.)
      // para que la tabla de resultados no muestre la colección "en blanco".
      // Si falla, el análisis sigue con el metadata mínimo.
      const ctx = await getCollectionContext(item.id_data)
        .catch(err => { console.error('❌ Contexto de colección de terceros:', err.message); return null; });
      const nombre = result.header.nombre_datos;
      const especieUnica = ctx && (ctx.unicos.species || ctx.unicos.scientificname);

      response_cells_array.push({
        id_source: 'terceros',
        data: [{
          level_id: `terceros:${item.id_data}`,
          cells: result.rows.map(r => r.cell_id),
          metadata: {
            nombre_datos: nombre,
            id_data: item.id_data,
            fuente: 'Mis datos',
            especie: especieUnica || nombre,
            registros: ctx ? ctx.registros : undefined,
            contexto: ctx ? ctx.contexto : undefined,
          }
        }]
      });
    } catch (error) {
      console.error('❌ Error resolviendo colección de terceros:', error.message);
    }
  }

  return response_cells_array;
}

/**
 * Para una malla irregular (resolución que no es "<n>km": state, mun, ageb,
 * cue) traduce las claves de INEGI de la región a los gridid numéricos de su
 * tabla de celdas (grid_<res>_aoi.gridid_<res>), sin repetidos. Regresa null
 * si la malla es regular (sus celdas ya son gridid) o no está en cat_grid.
 */
async function irregularGridIds(grid_id, claves) {
  const grid = await db.oneOrNone(
    'SELECT resolution, table_cell_name FROM cat_grid WHERE grid_id = $1', [grid_id]);
  if (!grid || /^\d+km$/.test(grid.resolution)) return null;
  const rows = await db.any(
    'SELECT DISTINCT $1:name AS id FROM $2:name WHERE clave = ANY($3::text[])',
    ['gridid_' + grid.resolution, grid.table_cell_name, claves.map(String)]);
  return new Set(rows.map(r => Number(r.id)));
}

async function getGridLength(grid_id){

  console.log("getGridLength")

  console.log("grid_id: " + grid_id)

	const config = {
	        headers: {
	            'Content-Type': 'application/json',
	        }
	    };

	let grid_length;
	let regionCellsSet = null;

	try {

		const url = url_gridid+grid_id
		const response = await axios.get(url, config);

      	grid_length = response.data.n
      	console.log("grid_length: " + grid_length)

      	// Build a Set of valid region cell IDs for filtering covar/target cells
      	if (Array.isArray(response.data.cells)) {
      	  const cells = response.data.cells;
      	  // Las mallas irregulares (estados, municipios, AGEB, cuencas) traen en
      	  // la región la CLAVE de INEGI ('19019'), no el gridid numérico que usan
      	  // las fuentes (SNIB, WorldClim, …); sin traducirla ninguna celda "está
      	  // en la región" y el análisis sale vacío. Además vienen claves repetidas.
      	  const ids = await irregularGridIds(grid_id, cells);
      	  if (ids) {
      	    regionCellsSet = ids;
      	    grid_length = ids.size;
      	    console.log("grid_length (malla irregular, claves → gridid): " + grid_length);
      	  } else {
      	    regionCellsSet = new Set(cells.map(Number));
      	  }
      	}

    }
    catch (error) {
      	console.error(`❌ Error:`, error.message);
    }

	return { n: grid_length, regionCellsSet }

}


// ===================== Redes de inferencia (análisis de comunidad) =====================
// Equivalente v2 de getTaxonsGroupNodes/getTaxonsGroupEdges de la versión estable:
// aristas nodo fuente → nodo destino con ε/score de la v1, para todas las fuentes
// (SNIB o GBIF, capas y colecciones propias). El resultado queda en Redis por uuid;
// getNetEdges / getNetCells / getNetCsv lo consultan sin recalcular.

const NET_TTL_SECONDS = 60 * 60;
const SNIB_SOURCE = 1;
const GBIF_SOURCE = 3;
// Fuentes taxonómicas: las únicas que aceptan los filtros de fecha y fósiles.
const TAXONOMY_SOURCES = [SNIB_SOURCE, GBIF_SOURCE];

/** Celdas de un grupo (fuente o destino) en la malla, con sus filtros de fecha/fósiles. */
async function getNetGroupCells(items, grid_id, filters, authUser) {
  const list = Array.isArray(items) ? items : [];
  const terceros = list.filter(i => i && i.id_source === 'terceros');
  const taxonomy = list.filter(i => i && TAXONOMY_SOURCES.includes(Number(i.id_source)));
  const layers = list.filter(i => i && i.id_source !== 'terceros' && !TAXONOMY_SOURCES.includes(Number(i.id_source)));
  return [
    ...(await getDataInterccion(await getSourceIds(taxonomy), grid_id, filters)),
    ...(await getDataInterccion(await getSourceIds(layers), grid_id)),
    ...(await getThirdPartyCellsData(terceros, grid_id, authUser)),
  ];
}

/** Nodos sin celdas (para respuesta y Redis); celdas = cuántas tiene. */
const netNodeSummary = (node) => ({
  id: node.id, grupo: node.grupo, id_source: node.id_source, level_id: node.level_id,
  label: node.label, metadata: node.metadata, celdas: node.cells.size,
});

const netNumber = (v, def) => (Number.isFinite(Number(v)) ? Number(v) : def);
/** Como netNumber, pero ausente o vacío → null (Number(null) sería 0). */
const netOptNumber = (v) => (v === null || v === undefined || v === '' ? null : netNumber(v, null));

exports.get_NetRelation = async function(req, res) {
  debug("get_NetRelation");

  const grid_id = verb_utils.getParam(req, 'grid_id', 1);
  const min_occ = Math.max(0, parseInt(verb_utils.getParam(req, 'min_occ', 5), 10) || 0);
  const source_body = verb_utils.getParam(req, 'source', []);
  const target_body = verb_utils.getParam(req, 'target', []);
  const source_filters = buildTargetFilters(verb_utils.getParam(req, 'source_filters', null));
  const target_filters = buildTargetFilters(verb_utils.getParam(req, 'target_filters', null));
  const min_abs_eps = Math.max(0, netNumber(verb_utils.getParam(req, 'min_abs_eps', 2), 2));
  const limit = Math.min(100000, Math.max(1, parseInt(verb_utils.getParam(req, 'limit', 20000), 10) || 20000));

  if (!Array.isArray(source_body) || !source_body.length || !Array.isArray(target_body) || !target_body.length) {
    return res.status(400).json({ error: 'Se requieren nodos fuente y nodos destino', codigo: 'sin_grupos' });
  }
  // SNIB y GBIF no se combinan: uno es subconjunto del otro y las relaciones entre ellos no significan nada.
  const usados = new Set([...source_body, ...target_body].map(i => Number(i && i.id_source)));
  if (usados.has(SNIB_SOURCE) && usados.has(GBIF_SOURCE)) {
    return res.status(400).json({ error: 'No se pueden combinar SNIB y GBIF en el mismo análisis', codigo: 'snib_gbif' });
  }

  try {
    const t0 = Date.now();
    const grid = await getGridLength(grid_id);
    const n = grid.n;
    if (!(n > 0)) return res.status(400).json({ error: 'Malla sin celdas en la región', codigo: 'malla' });

    const [sourceData, targetData] = await Promise.all([
      getNetGroupCells(source_body, grid_id, source_filters, req.authUser),
      getNetGroupCells(target_body, grid_id, target_filters, req.authUser),
    ]);
    const sources = net_utils.buildNodes(sourceData, 'fuente', grid.regionCellsSet);
    const targets = net_utils.buildNodes(targetData, 'destino', grid.regionCellsSet);
    const tCells = Date.now();

    const { edges, stats } = net_utils.computeEdges(sources, targets, n, min_occ);
    const tEdges = Date.now();

    const nodes = [...sources, ...targets];
    const nodesSummary = nodes.map(netNodeSummary);
    const cellsById = Object.fromEntries(nodes.map(nd => [nd.id, [...nd.cells]]));
    const meta = {
      grid_id, n, min_occ, min_abs_eps,
      source: source_body, target: target_body,
      source_filters: verb_utils.getParam(req, 'source_filters', null),
      target_filters: verb_utils.getParam(req, 'target_filters', null),
      stats,
      tiempos_ms: { celdas: tCells - t0, aristas: tEdges - tCells },
    };

    const uuid = uuidv4();
    await Promise.all([
      redis_client.set(uuid + "_Net", JSON.stringify({ meta, nodes: nodesSummary }), { EX: NET_TTL_SECONDS }),
      redis_client.set(uuid + "_NetEdges", JSON.stringify(edges), { EX: NET_TTL_SECONDS }),
      redis_client.set(uuid + "_NetCells", JSON.stringify(cellsById), { EX: NET_TTL_SECONDS }),
    ]);

    // Historial (solo con sesión): mismo registro que Nicho, marcado como red para
    // que Mi cuenta lo distinga y "Re-ejecutar" vuelva al asistente de Redes.
    if (req.authUser) {
      const { sessionid, meta: clientMeta, ...netPayload } = req.body || {};
      usersDb.none(
        'INSERT INTO analisis_historial (userid, uuid_redis, grid_id, min_occ, payload, meta) VALUES ($1, $2, $3, $4, $5, $6)',
        [req.authUser.userid, uuid, grid_id, min_occ, { ...netPayload, tipo: 'redes' }, { ...(clientMeta || {}), tipo: 'redes' }]
      ).catch(err => debug('No se pudo guardar la red en el historial: ' + (err.message || err)));
    }

    const filtered = net_utils.filterEdges(edges, { minAbsEps: min_abs_eps, limit });
    debug(`get_NetRelation: ${sources.length} fuentes × ${stats.destinos_validos} destinos = ${stats.pares} pares, `
      + `${edges.length} guardadas, ${filtered.total} con |ε| ≥ ${min_abs_eps} (${tEdges - t0} ms)`);

    res.status(200).json({
      uuid, grid_id, n, min_occ, min_abs_eps,
      nodes: nodesSummary,
      edges: filtered.edges,
      total_edges: filtered.total,
      stats,
      tiempos_ms: meta.tiempos_ms,
    });
  } catch (error) {
    console.error('❌ Error en get_NetRelation:', error.message);
    res.status(500).json({ error: 'Error al calcular la red' });
  }
};

/** Aristas de un análisis ya calculado, con otro umbral de |ε|, signo o página. */
exports.get_NetEdges = async function(req, res) {
  const uuid = verb_utils.getParam(req, 'uuid', null);
  if (!uuid) return res.status(400).json({ error: 'Falta uuid' });
  try {
    const raw = await redis_client.get(uuid + "_NetEdges");
    if (!raw) return res.status(404).json({ error: 'El análisis expiró; vuelve a generarlo', codigo: 'expirado' });
    const result = net_utils.filterEdges(JSON.parse(raw), {
      minAbsEps: Math.max(0, netNumber(verb_utils.getParam(req, 'min_abs_eps', 2), 2)),
      signo: ['positivo', 'negativo'].includes(verb_utils.getParam(req, 'signo', 'ambos')) ? verb_utils.getParam(req, 'signo') : 'ambos',
      limit: Math.min(100000, Math.max(1, parseInt(verb_utils.getParam(req, 'limit', 20000), 10) || 20000)),
      offset: Math.max(0, parseInt(verb_utils.getParam(req, 'offset', 0), 10) || 0),
      // Rango de una barra del histograma (opcional): epsDesde ≤ ε < epsHasta.
      epsDesde: netOptNumber(verb_utils.getParam(req, 'eps_desde', null)),
      epsHasta: netOptNumber(verb_utils.getParam(req, 'eps_hasta', null)),
      // Fracción superior de la lista de aristas por ε con signo (opcional): 0.25 = cuartil superior, 0.01 = percentil 99.
      cuantil: netOptNumber(verb_utils.getParam(req, 'cuantil', null)),
    });
    res.status(200).json({
      uuid, total_edges: result.total, edges: result.edges,
      ...(result.quantile ? { corte_eps: result.quantile.corte, aristas_base: result.quantile.base } : {}),
    });
  } catch (error) {
    console.error('❌ Error en get_NetEdges:', error.message);
    res.status(500).json({ error: 'Error al obtener aristas' });
  }
};

/** Celdas de uno o más nodos (mapa) y, con dos nodos, las que comparten (arista). */
exports.get_NetCells = async function(req, res) {
  const uuid = verb_utils.getParam(req, 'uuid', null);
  const ids = verb_utils.getParam(req, 'nodes', []);
  if (!uuid || !Array.isArray(ids) || ids.length === 0 || ids.length > 50) {
    return res.status(400).json({ error: 'Se requieren uuid y de 1 a 50 nodos' });
  }
  try {
    const raw = await redis_client.get(uuid + "_NetCells");
    if (!raw) return res.status(404).json({ error: 'El análisis expiró; vuelve a generarlo', codigo: 'expirado' });
    const all = JSON.parse(raw);
    const cells = Object.fromEntries(ids.filter(id => all[id]).map(id => [id, all[id]]));
    let interseccion = null;
    if (ids.length === 2 && all[ids[0]] && all[ids[1]]) {
      const b = new Set(all[ids[1]]);
      interseccion = all[ids[0]].filter(c => b.has(c));
    }
    res.status(200).json({ uuid, cells, interseccion });
  } catch (error) {
    console.error('❌ Error en get_NetCells:', error.message);
    res.status(500).json({ error: 'Error al obtener celdas' });
  }
};

/** CSV de aristas (todas las guardadas, las que pasan min_abs_eps o las del cuantil superior por ε). */
exports.get_NetCsv = async function(req, res) {
  const uuid = verb_utils.getParam(req, 'uuid', null);
  if (!uuid) return res.status(400).json({ error: 'Falta uuid' });
  try {
    const [rawNet, rawEdges] = await Promise.all([redis_client.get(uuid + "_Net"), redis_client.get(uuid + "_NetEdges")]);
    if (!rawNet || !rawEdges) return res.status(404).json({ error: 'El análisis expiró; vuelve a generarlo', codigo: 'expirado' });
    const nodesById = Object.fromEntries(JSON.parse(rawNet).nodes.map(nd => [nd.id, nd]));
    const minAbsEps = Math.max(0, netNumber(verb_utils.getParam(req, 'min_abs_eps', 0), 0));
    const cuantil = netOptNumber(verb_utils.getParam(req, 'cuantil', null));
    const { edges } = net_utils.filterEdges(JSON.parse(rawEdges), { minAbsEps, cuantil, limit: net_utils.MAX_STORED_EDGES });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="red_${uuid.slice(0, 8)}.csv"`);
    res.status(200).send(net_utils.edgesToCsv(edges, nodesById));
  } catch (error) {
    console.error('❌ Error en get_NetCsv:', error.message);
    res.status(500).json({ error: 'Error al generar el CSV' });
  }
};
