from __future__ import unicode_literals

import frappe
from frappe.utils import getdate

from escopil_app.project_management.utils import get_vehicle_log_cost_date


def execute():
	"""Move existing Vehicle Log costs from the log's date to Data de Abastecimento."""
	if not frappe.db.has_column("Vehicle Log", "data_de_abastecimento"):
		print("Vehicle Log.data_de_abastecimento not found: cost entry dates left unchanged")
		return

	cost_dates = {
		log.name: get_vehicle_log_cost_date(log)
		for log in frappe.get_all("Vehicle Log", fields=["name", "date", "data_de_abastecimento"])
	}

	entries = frappe.get_all(
		"Project Cost Entry",
		filters={"reference_doctype": "Vehicle Log", "is_auto_generated": 1},
		fields=["name", "reference_name", "posting_date"],
	)
	updated = 0
	for entry in entries:
		cost_date = cost_dates.get(entry.reference_name)
		if not cost_date or cost_date == getdate(entry.posting_date):
			continue
		# written directly: auto-generated entries reject edits through the document
		frappe.db.set_value("Project Cost Entry", entry.name, "posting_date", cost_date)
		updated += 1

	print("Vehicle Log cost entries redated: {0} of {1}".format(updated, len(entries)))
