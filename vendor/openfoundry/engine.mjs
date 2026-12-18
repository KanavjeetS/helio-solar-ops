// Generated from OpenFoundry (Apache-2.0). See LICENSE and NOTICE.md.

// vendor/openfoundry/query-engine.ts
var ObjectSetQueryEngine = class {
  // -------------------------------------------------------------------------
  // ObjectSet evaluation
  // -------------------------------------------------------------------------
  /**
   * Resolves an ObjectSetDefinition to a filtered array of objects.
   * The `allObjects` callback is used to fetch all objects of a given type.
   */
  evaluate(objects, definition) {
    const t = definition.type.toUpperCase();
    switch (t) {
      case "BASE":
        if (definition.objectType) {
          return objects.filter(
            (obj) => obj.objectType === definition.objectType
          );
        }
        return objects;
      case "FILTER": {
        const source = definition.objectSet ? this.evaluate(objects, definition.objectSet) : objects;
        if (definition.where) {
          return source.filter((obj) => this.evaluateWhere(obj, definition.where));
        }
        if (definition.filter) {
          return source.filter((obj) => this.evaluateCanonicalFilter(obj, definition.filter));
        }
        return source;
      }
      case "UNION": {
        if (!definition.objectSets) return objects;
        const seen = /* @__PURE__ */ new Set();
        const result = [];
        for (const setDef of definition.objectSets) {
          for (const obj of this.evaluate(objects, setDef)) {
            const key = objKey(obj);
            if (!seen.has(key)) {
              seen.add(key);
              result.push(obj);
            }
          }
        }
        return result;
      }
      case "INTERSECT": {
        if (!definition.objectSets || definition.objectSets.length === 0)
          return [];
        const sets = definition.objectSets.map(
          (s) => this.evaluate(objects, s)
        );
        const keySets = sets.map(
          (s) => new Set(s.map((o) => objKey(o)))
        );
        return sets[0].filter(
          (obj) => keySets.every((ks) => ks.has(objKey(obj)))
        );
      }
      case "SUBTRACT": {
        if (!definition.objectSets || definition.objectSets.length < 2)
          return objects;
        const [leftDef, rightDef] = definition.objectSets;
        const left = this.evaluate(objects, leftDef);
        const rightKeys = new Set(
          this.evaluate(objects, rightDef).map((o) => objKey(o))
        );
        return left.filter((obj) => !rightKeys.has(objKey(obj)));
      }
      case "STATIC": {
        if (!definition.primaryKeys) return [];
        const keySet = new Set(definition.primaryKeys);
        return objects.filter(
          (obj) => keySet.has(String(obj.primaryKey ?? "")) && (!definition.objectType || obj.objectType === definition.objectType)
        );
      }
      default:
        return objects;
    }
  }
  // -------------------------------------------------------------------------
  // Where clause evaluation (API wire format)
  // -------------------------------------------------------------------------
  evaluateWhere(obj, where) {
    const t = where.type.toLowerCase();
    const field = where.field ?? where.property;
    const props = obj.properties ?? obj;
    switch (t) {
      case "eq":
        return props[field] === where.value;
      case "neq":
        return props[field] !== where.value;
      case "gt":
        return compareValues(props[field], where.value) > 0;
      case "gte":
        return compareValues(props[field], where.value) >= 0;
      case "lt":
        return compareValues(props[field], where.value) < 0;
      case "lte":
        return compareValues(props[field], where.value) <= 0;
      case "contains": {
        const val = props[field];
        return typeof val === "string" && val.includes(String(where.value));
      }
      case "startswith":
      case "starts_with": {
        const val = props[field];
        return typeof val === "string" && val.startsWith(String(where.value));
      }
      case "endswith":
      case "ends_with": {
        const val = props[field];
        return typeof val === "string" && val.endsWith(String(where.value));
      }
      case "isnull":
      case "is_null":
        return props[field] === null || props[field] === void 0;
      case "in": {
        const val = props[field];
        const values = where.values ?? where.value;
        return Array.isArray(values) && values.includes(val);
      }
      case "and": {
        const clauses = where.value;
        if (!Array.isArray(clauses)) return true;
        return clauses.every((c) => this.evaluateWhere(obj, c));
      }
      case "or": {
        const clauses = where.value;
        if (!Array.isArray(clauses)) return true;
        return clauses.some((c) => this.evaluateWhere(obj, c));
      }
      case "not": {
        const inner = where.filter ?? where.value;
        if (!inner) return true;
        return !this.evaluateWhere(obj, inner);
      }
      default:
        return true;
    }
  }
  // -------------------------------------------------------------------------
  // Canonical filter evaluation (internal uppercase format)
  // -------------------------------------------------------------------------
  evaluateCanonicalFilter(obj, filter) {
    const props = obj.properties ?? obj;
    switch (filter.type) {
      case "AND":
        return filter.filters.every((f) => this.evaluateCanonicalFilter(obj, f));
      case "OR":
        return filter.filters.some((f) => this.evaluateCanonicalFilter(obj, f));
      case "NOT":
        return !this.evaluateCanonicalFilter(obj, filter.filter);
      case "EQUALS":
        return props[filter.property] === filter.value;
      case "CONTAINS": {
        const val = props[filter.property];
        return typeof val === "string" && val.includes(filter.value);
      }
      case "STARTS_WITH": {
        const val = props[filter.property];
        return typeof val === "string" && val.startsWith(filter.value);
      }
      case "GT":
        return compareValues(props[filter.property], filter.value) > 0;
      case "GTE":
        return compareValues(props[filter.property], filter.value) >= 0;
      case "LT":
        return compareValues(props[filter.property], filter.value) < 0;
      case "LTE":
        return compareValues(props[filter.property], filter.value) <= 0;
      case "IS_NULL":
        return props[filter.property] === null || props[filter.property] === void 0;
      case "HAS_PROPERTY":
        return props[filter.property] !== null && props[filter.property] !== void 0;
      case "IN_SET": {
        const val = props[filter.property];
        return filter.values.includes(val);
      }
      case "RANGE": {
        const val = props[filter.property];
        if (typeof val !== "number") return false;
        if (filter.gt !== void 0 && val <= filter.gt) return false;
        if (filter.gte !== void 0 && val < filter.gte) return false;
        if (filter.lt !== void 0 && val >= filter.lt) return false;
        if (filter.lte !== void 0 && val > filter.lte) return false;
        return true;
      }
      default:
        return true;
    }
  }
  // -------------------------------------------------------------------------
  // Aggregation
  // -------------------------------------------------------------------------
  aggregate(objects, aggregations, groupBy) {
    if (groupBy && groupBy.length > 0) {
      const groups = /* @__PURE__ */ new Map();
      for (const obj of objects) {
        const props = obj.properties ?? obj;
        const key = groupBy.map((g) => String(props[g.field] ?? "__null__")).join("|");
        const group = groups.get(key) ?? [];
        group.push(obj);
        groups.set(key, group);
      }
      const results = [];
      for (const [, groupObjects] of groups) {
        const firstProps = groupObjects[0].properties ?? groupObjects[0];
        const group = {};
        for (const g of groupBy) {
          group[g.field] = firstProps[g.field];
        }
        const metrics2 = this.computeMetrics(groupObjects, aggregations);
        results.push({ group, metrics: metrics2 });
      }
      return results;
    }
    const metrics = this.computeMetrics(objects, aggregations);
    return [{ group: {}, metrics }];
  }
  computeMetrics(objects, aggregations) {
    const metrics = {};
    for (const agg of aggregations) {
      const name = agg.name ?? agg.type;
      const field = agg.field ?? agg.property;
      const t = agg.type.toLowerCase();
      switch (t) {
        case "count":
          metrics[name] = objects.length;
          break;
        case "sum": {
          const nums = extractNums(objects, field);
          metrics[name] = nums.reduce((a, b) => a + b, 0);
          break;
        }
        case "avg": {
          const nums = extractNums(objects, field);
          metrics[name] = nums.length > 0 ? nums.reduce((a, b) => a + b, 0) / nums.length : 0;
          break;
        }
        case "min": {
          const nums = extractNums(objects, field);
          metrics[name] = nums.length > 0 ? Math.min(...nums) : 0;
          break;
        }
        case "max": {
          const nums = extractNums(objects, field);
          metrics[name] = nums.length > 0 ? Math.max(...nums) : 0;
          break;
        }
        case "approximate_distinct":
        case "exact_distinct": {
          const vals = new Set(
            objects.map((o) => {
              const p = o.properties ?? o;
              return p[field];
            }).filter((v) => v !== null && v !== void 0)
          );
          metrics[name] = vals.size;
          break;
        }
        default:
          metrics[name] = 0;
      }
    }
    return metrics;
  }
  // -------------------------------------------------------------------------
  // Full-text search
  // -------------------------------------------------------------------------
  search(objects, options) {
    const terms = options.query.toLowerCase().split(/\s+/).filter(Boolean);
    if (terms.length === 0) {
      return { data: objects, totalCount: objects.length };
    }
    const fields = options.fields;
    const matched = objects.filter((obj) => {
      const props = obj.properties ?? obj;
      const searchFields = fields ?? Object.keys(props);
      return terms.some(
        (term) => searchFields.some((f) => {
          const val = props[f];
          return typeof val === "string" && val.toLowerCase().includes(term);
        })
      );
    });
    let sorted = matched;
    if (options.orderBy) {
      const { field, direction } = options.orderBy;
      sorted = [...matched].sort((a, b) => {
        const pa = (a.properties ?? a)[field];
        const pb = (b.properties ?? b)[field];
        if (pa === pb) return 0;
        if (pa === void 0 || pa === null) return 1;
        if (pb === void 0 || pb === null) return -1;
        const cmp = pa < pb ? -1 : 1;
        return direction === "desc" ? -cmp : cmp;
      });
    }
    const totalCount = sorted.length;
    const pageSize = options.pageSize ?? 20;
    const offset = options.pageToken ? parseInt(options.pageToken, 10) : 0;
    const data = sorted.slice(offset, offset + pageSize);
    return { data, totalCount };
  }
};
function objKey(obj) {
  return String(obj.rid ?? obj.primaryKey ?? JSON.stringify(obj));
}
function compareValues(a, b) {
  if (a === b) return 0;
  if (a === null || a === void 0) return -1;
  if (b === null || b === void 0) return 1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a) < String(b) ? -1 : 1;
}
function extractNums(objects, field) {
  return objects.map((o) => {
    const props = o.properties ?? o;
    return props[field];
  }).filter((v) => typeof v === "number");
}

// vendor/openfoundry/marking-evaluator.ts
var MarkingEvaluator = class {
  markings = /* @__PURE__ */ new Map();
  userMarkings = /* @__PURE__ */ new Map();
  /**
   * Register a marking definition so the evaluator knows its type.
   */
  registerMarking(marking) {
    this.markings.set(marking.markingId, marking);
  }
  /**
   * Assign a set of marking IDs to a user (identified by RID).
   */
  setUserMarkings(userRid, markingIds) {
    this.userMarkings.set(userRid, new Set(markingIds));
  }
  /**
   * Check whether a user can access a resource that carries the given markings.
   */
  canAccess(userRid, resourceMarkings) {
    const userSet = this.userMarkings.get(userRid);
    if (!userSet) {
      return resourceMarkings.length === 0;
    }
    const mandatory = [];
    const discretionary = [];
    for (const markingId of resourceMarkings) {
      const marking = this.markings.get(markingId);
      if (!marking) {
        mandatory.push(markingId);
        continue;
      }
      if (marking.type === "MANDATORY" /* MANDATORY */) {
        mandatory.push(markingId);
      } else {
        discretionary.push(markingId);
      }
    }
    for (const m of mandatory) {
      if (!userSet.has(m)) {
        return false;
      }
    }
    if (discretionary.length > 0) {
      const hasAny = discretionary.some((d) => userSet.has(d));
      if (!hasAny) {
        return false;
      }
    }
    return true;
  }
  /**
   * Filter a list of resources, returning only those the user can access.
   */
  filterAccessible(userRid, resources) {
    return resources.filter((r) => this.canAccess(userRid, r.markings));
  }
};

// vendor/openfoundry/roles.ts
var ROLE_RANK = {
  discoverer: 1,
  viewer: 2,
  editor: 3,
  owner: 4
};
function roleSatisfies(held, required) {
  return ROLE_RANK[held] >= ROLE_RANK[required];
}
export {
  MarkingEvaluator,
  ObjectSetQueryEngine,
  roleSatisfies
};
