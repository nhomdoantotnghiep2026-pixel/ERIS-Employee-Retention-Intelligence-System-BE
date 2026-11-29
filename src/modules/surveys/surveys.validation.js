const { AppError } = require("../../common/errors/app-error")

const { ratingConfig, score } = require("./helpers/surveys.scoring")

const fail = (m) => {
  throw new AppError(400, m)
}

function object(x, keys) {
  if (
    !x ||
    typeof x !== "object" ||
    Array.isArray(x) ||
    Object.keys(x).some((k) => !keys.includes(k))
  )
    fail("Unsupported or invalid fields.")
}

function id(x) {
  if (
    !/^[1-9]\d*$/.test(String(x)) ||
    !Number.isSafeInteger(Number(x)) ||
    Number(x) > 2147483647
  )
    fail("Invalid ID.")
  return Number(x)
}

function text(x, max, required = true) {
  if (!required && (x == null || x === "")) return null
  if (
    typeof x !== "string" ||
    !x.trim() ||
    x.trim().length > max ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(x)
  )
    fail("Invalid text value.")
  return x.trim()
}

function survey(b, patch = false) {
  const keys = [
    "title",
    "description",
    "categoryIds",
    "questions",
    "startDate",
    "endDate",
    "audience",
  ]
  object(b, keys)
  if (patch && !Object.keys(b).length) fail("Empty update.")
  const d = {}
  for (const k of keys) {
    if (patch && !Object.hasOwn(b, k)) continue
    if (k === "audience") {
      if (patch) fail("Use PUT /:id/invitations to change the draft audience.")
      if (Object.hasOwn(b, k)) d[k] = validateInvitationInput(b[k])
    } else if (k === "questions") {
      if (patch) fail("Use the question endpoints to edit saved questions.")
      const items = b[k] ?? []
      if (!Array.isArray(items) || items.length > 200)
        fail("questions must be an array, maximum 200.")
      d[k] = items.map(question)
    } else if (k === "categoryIds") {
      if (patch)
        fail("Selected topics cannot be changed through metadata updates.")
      if (!Array.isArray(b[k]) || !b[k].length || b[k].length > 50)
        fail("Choose at least one topic, maximum 50.")
      d[k] = b[k].map(id)
      if (new Set(d[k]).size !== d[k].length) fail("Duplicate categoryIds.")
    } else if (["title", "description"].includes(k))
      d[k] = text(b[k], k === "title" ? 255 : 4000, k === "title")
    else {
      const x = b[k]
      if (x == null || x === "") d[k] = null
      else {
        if (
          typeof x !== "string" ||
          !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/.test(
            x,
          ) ||
          !Number.isFinite(Date.parse(x))
        )
          fail("Use ISO date-time with timezone.")
        d[k] = new Date(x).toISOString()
      }
    }
  }
  if (d.startDate && d.endDate && d.startDate >= d.endDate)
    fail("endDate must be after startDate.")
  return d
}

function question(b) {
  object(b, [
    "questionText",
    "categoryId",
    "questionType",
    "answerConfig",
    "displayOrder",
  ])
  const d = {
    questionText: text(b.questionText, 4000),
    categoryId: id(b.categoryId),
    questionType: b.questionType,
    displayOrder: b.displayOrder ?? 0,
    answerConfig: null,
  }
  if (
    !Number.isInteger(d.displayOrder) ||
    d.displayOrder < 0 ||
    d.displayOrder > 10000
  )
    fail("Invalid displayOrder.")
  if (d.questionType === "TEXT") {
    if (b.answerConfig != null) fail("TEXT must not have answerConfig.")
    return d
  }
  if (d.questionType === "RATING") {
    object(b.answerConfig, ["min", "max", "labels"])
    if (
      b.answerConfig.min !== 1 ||
      b.answerConfig.max !== 5 ||
      !Array.isArray(b.answerConfig.labels) ||
      b.answerConfig.labels.length !== 5
    )
      fail("RATING requires min=1, max=5 and five labels.")
    d.answerConfig = {
      min: 1,
      max: 5,
      labels: b.answerConfig.labels.map((x) => text(x, 300)),
    }
    return d
  }
  if (!["SINGLE_CHOICE", "MULTIPLE_CHOICE"].includes(d.questionType))
    fail("Unsupported questionType.")
  object(b.answerConfig, ["options"])
  const opts = b.answerConfig.options
  if (!Array.isArray(opts) || opts.length < 2 || opts.length > 30)
    fail("Provide 2-30 options.")
  const seen = new Set()
  d.answerConfig = {
    options: opts.map((o) => {
      object(o, ["code", "label"])
      if (
        typeof o.code !== "string" ||
        !/^[A-Z][A-Z0-9_]{0,49}$/.test(o.code) ||
        seen.has(o.code)
      )
        fail("Option codes must be unique uppercase identifiers.")
      seen.add(o.code)
      return { code: o.code, label: text(o.label, 300) }
    }),
  }
  return d
}

function answers(b, qs) {
  object(b, ["answers"])
  if (!Array.isArray(b.answers) || b.answers.length > 200)
    fail("answers must be an array, max 200.")
  const map = new Map(qs.map((q) => [q.id, q])),
    seen = new Set()
  const result = b.answers.map((a) => {
    object(a, ["questionId", "answerValue", "comment"])
    const q = map.get(id(a.questionId))
    if (!q || seen.has(q.id)) fail("Unknown, foreign or duplicate question.")
    seen.add(q.id)
    let value = a.answerValue
    if (q.questionType === "TEXT") value = text(value, 4000)
    else if (q.questionType === "RATING") {
      if (!Number.isInteger(value) || value < 1 || value > 5)
        fail("RATING answerValue must be an integer from 1 to 5.")
    } else {
      object(value, ["selectedCodes"])
      const codes = value.selectedCodes,
        opts = q.answerConfig?.options || []
      if (
        !Array.isArray(codes) ||
        !codes.length ||
        codes.length > opts.length ||
        new Set(codes).size !== codes.length ||
        codes.some(
          (c) => typeof c !== "string" || !opts.some((o) => o.code === c),
        ) ||
        (q.questionType === "SINGLE_CHOICE" && codes.length !== 1)
      )
        fail("Invalid option selection.")
      value = { selectedCodes: codes }
    }
    return {
      questionId: q.id,
      answerValue: value,
      comment: text(a.comment, 1000, false),
    }
  })
  if (qs.some((q) => !seen.has(q.id))) fail("Answer every question.")
  return result
}

function validateCreateSurveyInput(body) {
  return survey(body)
}

function validateUpdateSurveyInput(body) {
  return survey(body, true)
}

function validateNoQueryParameters(query) {
  if (Object.keys(query).length) fail("Unsupported query parameters.")
}


function invitationFilters(input = {}, paginated = false) {
  const allowed = ["search", "departmentId", "positionId", "employmentType"]
  object(input, paginated ? [...allowed, "limit", "offset"] : allowed)
  const filters = {}
  if (Object.hasOwn(input, "search")) filters.search = text(input.search, 150)
  for (const key of ["departmentId", "positionId"])
    if (Object.hasOwn(input, key)) {
      if (!["string", "number"].includes(typeof input[key])) fail(`Invalid ${key}.`)
      filters[key] = id(input[key])
    }
  if (Object.hasOwn(input, "employmentType")) {
    if (!["FULL_TIME", "PART_TIME", "CONTRACT"].includes(input.employmentType))
      fail("employmentType must be FULL_TIME, PART_TIME or CONTRACT.")
    filters.employmentType = input.employmentType
  }
  if (paginated) {
    for (const [key, fallback, maximum] of [["limit", 25, 200], ["offset", 0, 1000000]]) {
      const raw = input[key] ?? fallback
      if (!/^\d+$/.test(String(raw)) || !Number.isSafeInteger(Number(raw)) ||
          Number(raw) > maximum || Number(raw) < (key === "limit" ? 1 : 0))
        fail(`Invalid ${key}.`)
      filters[key] = Number(raw)
    }
  }
  return filters
}

function invitationIds(value, required = true) {
  if (!Array.isArray(value) || value.length > 10000 || (required && !value.length))
    fail("Choose 1 to 10000 employees.")
  const ids = value.map(item => {
    if (!["string", "number"].includes(typeof item)) fail("Invalid employee ID.")
    return id(item)
  })
  if (new Set(ids).size !== ids.length) fail("Duplicate employee IDs.")
  return ids
}

function validateInvitationInput(body) {
  object(body, ["mode", "employeeIds", "filters", "excludedEmployeeIds"])
  if (body.mode === "SELECTED") {
    if (Object.hasOwn(body, "filters") || Object.hasOwn(body, "excludedEmployeeIds"))
      fail("SELECTED accepts only mode and employeeIds.")
    return { mode: "SELECTED", employeeIds: invitationIds(body.employeeIds) }
  }
  if (body.mode === "ALL") {
    if (Object.hasOwn(body, "employeeIds")) fail("ALL does not accept employeeIds.")
    return { mode: "ALL", filters: invitationFilters(body.filters ?? {}),
      excludedEmployeeIds: invitationIds(body.excludedEmployeeIds ?? [], false) }
  }
  fail("mode must be SELECTED or ALL.")
}

module.exports = {
  validateInvitationInput,
  validateInvitationQuery: (query) => invitationFilters(query, true),
  validateSurveyId: id,
  validateCreateSurveyInput,
  validateUpdateSurveyInput,
  validateSurveyQuestionInput: question,
  validateAnswersForQuestions: answers,
  validateNoQueryParameters,
  id,
  text,
  survey,
  question,
  answers,
  score,
  ratingConfig,
}
