async function holidayReferences(db, holiday) {
  // Derived attendance stores holiday IDs in its audit. Legacy HOLIDAY rows only have a work date.
  // Leave calendars are derived from the saved record's date range, with no persisted holiday ID.
  const { rows: [references] } = await db.query(`
    SELECT (
      EXISTS (
        SELECT 1 FROM audit_logs
        WHERE entity_type = 'attendance'
          AND (new_value #> '{derived_source,holiday_ids}') @> jsonb_build_array($1::int)
      ) OR EXISTS (
        SELECT 1 FROM attendance
        WHERE attendance_status = 'HOLIDAY' AND work_date BETWEEN $2::date AND $3::date
      )
    ) AS attendance,
    EXISTS (
      SELECT 1 FROM employee_leave_records
      WHERE start_date <= $3::date AND end_date >= $2::date
    ) AS leave
  `, [holiday.id, holiday.start_date, holiday.end_date]);
  return references;
}

module.exports = { holidayReferences };
