// Test-only persistence adapter shared by the social features (messages, notifications...).
// It keeps the real Mongoose schema validation and mimics the subset of MongoDB queries the routes use:
// equality (including "array contains"), $ne/$in/$nin/$lt/$lte/$gt/$gte, $or/$and, dotted paths,
// sort/skip/limit, upsert with $setOnInsert, $set/$inc/$unset and unique indexes.
// Every operation runs synchronously once started, like an atomic single-document write.

const isObjectId = value => value?._bsontype === 'ObjectId' || value?._bsontype === 'ObjectID';

/** Stored rows only contain strings (ids), Dates, numbers, booleans, arrays and plain objects. */
export function normalize(value) {
  if (value == null || value instanceof Date) return value;
  if (isObjectId(value)) return String(value);
  if (value instanceof Map) return Object.fromEntries([...value].map(([key, item]) => [key, normalize(item)]));
  if (Array.isArray(value)) return value.map(normalize);
  if (typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, normalize(item)]));
  return value;
}

const read = (row, path) => path.split('.').reduce((value, key) => value == null ? undefined : value[key], row);
function write(row, path, value) {
  const keys = path.split('.'), last = keys.pop();
  const target = keys.reduce((node, key) => (node[key] ??= {}), row);
  if (value === undefined) delete target[last]; else target[last] = value;
}

function compare(a, b) {
  const dates = a instanceof Date || b instanceof Date;
  const x = dates ? new Date(a).getTime() : typeof a === 'number' ? a : String(a);
  const y = dates ? new Date(b).getTime() : typeof b === 'number' ? b : String(b);
  return x < y ? -1 : x > y ? 1 : 0;
}
const equal = (a, b) => a == null || b == null ? a == null && b == null : compare(a, b) === 0;
const isOperator = value => value && typeof value === 'object' && !(value instanceof Date) && !Array.isArray(value)
  && Object.keys(value).some(key => key.startsWith('$'));

function test(value, condition) {
  if (isOperator(condition)) {
    return Object.entries(condition).every(([operator, argument]) => {
      switch (operator) {
        case '$ne': return !test(value, argument);
        case '$in': return argument.some(item => test(value, item));
        case '$nin': return !argument.some(item => test(value, item));
        case '$lt': return value != null && compare(value, argument) < 0;
        case '$lte': return value != null && compare(value, argument) <= 0;
        case '$gt': return value != null && compare(value, argument) > 0;
        case '$gte': return value != null && compare(value, argument) >= 0;
        case '$exists': return (value !== undefined) === Boolean(argument);
        default: throw new Error(`Opérateur non simulé : ${operator}`);
      }
    });
  }
  if (Array.isArray(value) && !Array.isArray(condition)) return value.some(item => equal(item, condition));
  return equal(value, condition);
}

export function matches(row, filter) {
  return Object.entries(filter).every(([key, condition]) => {
    if (key === '$or') return condition.some(part => matches(row, part));
    if (key === '$and') return condition.every(part => matches(row, part));
    return test(read(row, key), condition);
  });
}

function sorter(spec) {
  const keys = Object.entries(spec);
  return (a, b) => {
    for (const [key, direction] of keys) {
      const [x, y] = [read(a, key), read(b, key)];
      if (x == null && y == null) continue;
      if (x == null) return -direction;
      if (y == null) return direction;
      const result = compare(x, y);
      if (result) return result * direction;
    }
    return 0;
  };
}

function applyUpdate(row, update, inserting) {
  const operations = Object.keys(update).some(key => key.startsWith('$')) ? update : { $set: update };
  for (const [operator, fields] of Object.entries(operations)) {
    for (const [path, value] of Object.entries(fields ?? {})) {
      if (operator === '$set' || (operator === '$setOnInsert' && inserting)) write(row, path, normalize(value));
      else if (operator === '$inc') write(row, path, (read(row, path) ?? 0) + value);
      else if (operator === '$unset') write(row, path, undefined);
      else if (operator !== '$setOnInsert') throw new Error(`Mise à jour non simulée : ${operator}`);
    }
  }
}

/**
 * Replaces the static query methods of `Model` with an in-memory implementation for the duration of test `t`.
 * `unique` lists the field combinations protected by a unique index, e.g. [['pair']] or [['userId', 'trackId']].
 */
export function installMemoryModel(t, Model, { unique = [] } = {}) {
  const rows = new Map();
  const timestamps = Boolean(Model.schema.options.timestamps);
  let clock = 0;
  // Strictly increasing dates keep createdAt ordering deterministic inside one millisecond.
  const now = () => new Date(Math.max(Date.now(), clock + 1));
  const tick = () => { const date = now(); clock = date.getTime(); return date; };

  const all = filter => [...rows.values()].filter(row => matches(row, normalize(filter ?? {})));
  const assertUnique = (candidate, ignoredId) => {
    for (const fields of unique) {
      const clash = [...rows.values()].some(row => String(row._id) !== String(ignoredId)
        && fields.every(field => equal(read(row, field), read(candidate, field))));
      if (clash) throw Object.assign(new Error(`E11000 duplicate key ${fields.join(',')}`), { code: 11000 });
    }
  };
  const validated = async fields => {
    const doc = new Model(fields);
    await doc.validate();
    return normalize(doc.toObject({ flattenMaps: true, depopulate: true }));
  };
  const query = produce => {
    let order, skip = 0, limit = Infinity;
    const result = async () => {
      const value = await produce();
      if (!Array.isArray(value)) return value == null ? null : structuredClone(value);
      const list = order ? [...value].sort(sorter(order)) : value;
      return structuredClone(list.slice(skip, skip + limit));
    };
    const chain = {
      sort: spec => { order = spec; return chain; },
      skip: n => { skip = n; return chain; },
      limit: n => { limit = n; return chain; },
      select: () => chain, populate: () => chain, lean: () => result(), exec: () => result(),
      // Comme une Query Mongoose : utilisable avec await, .then(), .catch() et .finally().
      then: (resolve, reject) => result().then(resolve, reject),
      catch: reject => result().catch(reject),
      finally: callback => result().finally(callback),
    };
    return chain;
  };

  t.mock.method(Model, 'create', async fields => {
    if (Array.isArray(fields)) return Promise.all(fields.map(Model.create));
    const doc = new Model(fields);
    await doc.validate();
    if (timestamps) { const date = tick(); doc.createdAt = date; doc.updatedAt = date; }
    const row = normalize(doc.toObject({ flattenMaps: true, depopulate: true }));
    assertUnique(row);
    rows.set(String(row._id), row);
    return doc;
  });
  t.mock.method(Model, 'find', filter => query(() => all(filter)));
  t.mock.method(Model, 'findOne', filter => query(() => all(filter)[0] ?? null));
  t.mock.method(Model, 'findById', id => query(() => rows.get(String(id)) ?? null));
  t.mock.method(Model, 'exists', filter => query(() => { const row = all(filter)[0]; return row ? { _id: row._id } : null; }));
  t.mock.method(Model, 'countDocuments', filter => query(() => all(filter).length));
  t.mock.method(Model, 'findOneAndUpdate', (filter, update, options = {}) => query(async () => {
    const existing = all(filter)[0];
    if (!existing && !options.upsert) return null;
    const draft = structuredClone(existing ?? Object.fromEntries(Object.entries(normalize(filter))
      .filter(([key, value]) => !key.startsWith('$') && !isOperator(value))));
    applyUpdate(draft, update, !existing);
    const row = await validated(draft);
    if (timestamps) { const date = tick(); row.createdAt = existing?.createdAt ?? date; row.updatedAt = date; }
    // Re-check the filter after the asynchronous validation, as MongoDB would within one atomic write.
    if (existing && !matches(rows.get(String(existing._id)) ?? {}, normalize(filter))) return null;
    assertUnique(row, existing?._id);
    rows.set(String(row._id), row);
    return options.new || options.returnDocument === 'after' ? row : existing ?? null;
  }));
  const updateRows = async (filter, update, many) => {
    const targets = many ? all(filter) : all(filter).slice(0, 1);
    for (const target of targets) {
      const draft = structuredClone(target);
      applyUpdate(draft, update, false);
      const row = await validated(draft);
      if (timestamps) { row.createdAt = target.createdAt; row.updatedAt = tick(); }
      rows.set(String(row._id), row);
    }
    return { acknowledged: true, matchedCount: targets.length, modifiedCount: targets.length };
  };
  t.mock.method(Model, 'updateOne', (filter, update) => query(() => updateRows(filter, update, false)));
  t.mock.method(Model, 'updateMany', (filter, update) => query(() => updateRows(filter, update, true)));
  const remove = (filter, many) => {
    const targets = many ? all(filter) : all(filter).slice(0, 1);
    targets.forEach(row => rows.delete(String(row._id)));
    return { acknowledged: true, deletedCount: targets.length };
  };
  t.mock.method(Model, 'deleteOne', filter => query(() => remove(filter, false)));
  t.mock.method(Model, 'deleteMany', filter => query(() => remove(filter, true)));
  t.mock.method(Model, 'findOneAndDelete', filter => query(() => {
    const row = all(filter)[0];
    if (row) rows.delete(String(row._id));
    return row ?? null;
  }));
  return rows;
}
