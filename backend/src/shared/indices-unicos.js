const { isDeepStrictEqual } = require('node:util');

async function indicesUnicosDisponiveis(model) {
  let indices;
  try {
    indices = await model.listIndexes();
  } catch (error) {
    if (error.code !== 26) throw error;
    indices = [];
  }

  const exigidos = model.schema.indexes().filter(([, config]) => config.unique);
  return exigidos.every(([key, config]) => indices.some(index =>
    index.unique === true && !index.sparse &&
    isDeepStrictEqual(index.partialFilterExpression, config.partialFilterExpression) &&
    JSON.stringify(index.key) === JSON.stringify(key)
  ));
}

module.exports = indicesUnicosDisponiveis;
