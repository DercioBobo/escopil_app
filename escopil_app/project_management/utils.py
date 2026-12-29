from __future__ import unicode_literals

import frappe
from frappe import _
from frappe.utils import flt, getdate

FUEL_RUBRICA = "Combustivel"


def validate_project_cost_control_tables(doc, method=None):
	_check_duplicate_billing_forecast_months(doc)
	_check_duplicate_budget_rubricas(doc)


def _check_duplicate_billing_forecast_months(doc):
	seen = set()
	for row in doc.get("custom_billing_forecast_overrides") or []:
		if not row.month_name or not row.year:
			continue
		key = (row.month_name, row.year)
		if key in seen:
			frappe.throw(
				_("Já existe uma previsão de faturação para {0}/{1} na tabela de Ajustes Mensais.").format(
					row.month_name, row.year
				)
			)
		seen.add(key)


def _check_duplicate_budget_rubricas(doc):
	seen = set()
	for row in doc.get("custom_budget_rubricas") or []:
		if not row.rubrica:
			continue
		if row.rubrica in seen:
			frappe.throw(
				_("A rubrica {0} já está na tabela de Rubricas do Orçamento.").format(row.rubrica)
			)
		seen.add(row.rubrica)


def create_cost_entries_from_purchase_invoice(doc, method=None):
	# one invoice == one rubrica, one project: the cost is the header total
	# (base_grand_total, i.e. c/ IVA), not the sum of the line items
	if not (doc.get("project") and doc.get("custom_rubrica")):
		return
	if not flt(doc.base_grand_total):
		return
	if _auto_entry_exists("Project Cost Entry", "Purchase Invoice", doc.name):
		return

	_sync(lambda: frappe.get_doc({
		"doctype": "Project Cost Entry",
		"project": doc.project,
		"rubrica": doc.custom_rubrica,
		"posting_date": doc.posting_date,
		"amount": doc.base_grand_total,
		"source_type": "Purchase Invoice",
		"reference_doctype": "Purchase Invoice",
		"reference_name": doc.name,
		"is_auto_generated": 1,
	}).insert(ignore_permissions=True), flag="in_project_cost_sync")


def remove_cost_entries_from_purchase_invoice(doc, method=None):
	names = frappe.get_all(
		"Project Cost Entry",
		filters={"reference_doctype": "Purchase Invoice", "reference_name": doc.name},
		pluck="name",
	)
	for name in names:
		_sync(lambda name=name: frappe.delete_doc("Project Cost Entry", name, ignore_permissions=True), flag="in_project_cost_sync")


def create_cost_entries_from_purchase_order(doc, method=None):
	# Petty Cash POs never turn into a Purchase Invoice, so they're the real
	# cost here and now, not just a commitment
	if doc.get("buying_mode") != "Petty Cash":
		return

	# one PO == one rubrica, one project: the cost is the header total
	# (base_grand_total, i.e. c/ IVA), not the sum of the line items
	if not (doc.get("project") and doc.get("custom_rubrica")):
		return
	if not flt(doc.base_grand_total):
		return
	if _auto_entry_exists("Project Cost Entry", "Purchase Order", doc.name):
		return

	_sync(lambda: frappe.get_doc({
		"doctype": "Project Cost Entry",
		"project": doc.project,
		"rubrica": doc.custom_rubrica,
		"posting_date": doc.transaction_date,
		"amount": doc.base_grand_total,
		"source_type": "Purchase Order (Petty Cash)",
		"reference_doctype": "Purchase Order",
		"reference_name": doc.name,
		"is_auto_generated": 1,
	}).insert(ignore_permissions=True), flag="in_project_cost_sync")


def remove_cost_entries_from_purchase_order(doc, method=None):
	names = frappe.get_all(
		"Project Cost Entry",
		filters={"reference_doctype": "Purchase Order", "reference_name": doc.name},
		pluck="name",
	)
	for name in names:
		_sync(lambda name=name: frappe.delete_doc("Project Cost Entry", name, ignore_permissions=True), flag="in_project_cost_sync")


def create_cost_entries_from_stock_entry(doc, method=None):
	if doc.stock_entry_type != "Material Issue" or not doc.project:
		return
	if not doc.get("custom_rubrica"):
		return
	if not flt(doc.total_outgoing_value):
		return
	if _auto_entry_exists("Project Cost Entry", "Stock Entry", doc.name):
		return

	_sync(lambda: frappe.get_doc({
		"doctype": "Project Cost Entry",
		"project": doc.project,
		"rubrica": doc.custom_rubrica,
		"posting_date": doc.posting_date,
		"amount": doc.total_outgoing_value,
		"source_type": "Stock Entry (Material Issue)",
		"reference_doctype": "Stock Entry",
		"reference_name": doc.name,
		"is_auto_generated": 1,
	}).insert(ignore_permissions=True), flag="in_project_cost_sync")


def remove_cost_entries_from_stock_entry(doc, method=None):
	names = frappe.get_all(
		"Project Cost Entry",
		filters={"reference_doctype": "Stock Entry", "reference_name": doc.name},
		pluck="name",
	)
	for name in names:
		_sync(lambda name=name: frappe.delete_doc("Project Cost Entry", name, ignore_permissions=True), flag="in_project_cost_sync")


def get_vehicle_log_cost_date(vehicle_log):
	# the cost belongs to the month the fuel was bought, not the month it was logged
	return getdate(vehicle_log.get("data_de_abastecimento") or vehicle_log.get("date"))


def create_cost_entries_from_vehicle_log(doc, method=None):
	if not doc.get("project") or not flt(doc.get("total_paid")):
		return
	if _auto_entry_exists("Project Cost Entry", "Vehicle Log", doc.name):
		return

	_sync(lambda: frappe.get_doc({
		"doctype": "Project Cost Entry",
		"project": doc.project,
		"rubrica": FUEL_RUBRICA,
		"posting_date": get_vehicle_log_cost_date(doc),
		"amount": doc.total_paid,
		"source_type": "Vehicle Log",
		"reference_doctype": "Vehicle Log",
		"reference_name": doc.name,
		"is_auto_generated": 1,
	}).insert(ignore_permissions=True), flag="in_project_cost_sync")


def remove_cost_entries_from_vehicle_log(doc, method=None):
	names = frappe.get_all(
		"Project Cost Entry",
		filters={"reference_doctype": "Vehicle Log", "reference_name": doc.name},
		pluck="name",
	)
	for name in names:
		_sync(lambda name=name: frappe.delete_doc("Project Cost Entry", name, ignore_permissions=True), flag="in_project_cost_sync")


def create_billing_entries_from_sales_invoice(doc, method=None):
	# one invoice == one project: the billed value is the header total
	# (base_net_total, i.e. s/ IVA), not the sum of the line items
	if not doc.get("project"):
		return
	if not flt(doc.base_net_total):
		return
	if _auto_entry_exists("Project Billing Entry", "Sales Invoice", doc.name):
		return

	_sync(lambda: frappe.get_doc({
		"doctype": "Project Billing Entry",
		"project": doc.project,
		"month": doc.posting_date,
		"billable_amount": doc.base_net_total,
		"source_type": "Sales Invoice",
		"reference_doctype": "Sales Invoice",
		"reference_name": doc.name,
		"is_auto_generated": 1,
	}).insert(ignore_permissions=True), flag="in_project_billing_sync")


def remove_billing_entries_from_sales_invoice(doc, method=None):
	names = frappe.get_all(
		"Project Billing Entry",
		filters={"reference_doctype": "Sales Invoice", "reference_name": doc.name},
		pluck="name",
	)
	for name in names:
		_sync(lambda name=name: frappe.delete_doc("Project Billing Entry", name, ignore_permissions=True), flag="in_project_billing_sync")


def _sync(action, flag="in_project_cost_sync"):
	frappe.flags[flag] = True
	try:
		action()
	finally:
		frappe.flags[flag] = False


# entry doctype -> the sync flag that lets its on_trash guard delete auto entries
_SYNC_FLAG = {
	"Project Cost Entry": "in_project_cost_sync",
	"Project Billing Entry": "in_project_billing_sync",
}


def _auto_entry_exists(entry_doctype, reference_doctype, reference_name):
	"""True when an auto-generated entry for this source document already exists.
	Every create_* path checks this first, so running it again — submit hook,
	manual sync, migration patch — never produces a second entry."""
	return bool(
		frappe.db.exists(
			entry_doctype,
			{
				"reference_doctype": reference_doctype,
				"reference_name": reference_name,
				"is_auto_generated": 1,
			},
		)
	)


def _dedupe_auto_entries(project):
	"""Remove any pre-existing duplicate auto-generated entries for a project
	(same source document referenced more than once), keeping the oldest."""
	removed = 0
	for entry_doctype, flag in _SYNC_FLAG.items():
		rows = frappe.get_all(
			entry_doctype,
			filters={
				"project": project,
				"is_auto_generated": 1,
				"reference_name": ["is", "set"],
			},
			fields=["name", "reference_doctype", "reference_name"],
			order_by="creation asc",
		)
		seen = set()
		for row in rows:
			key = (row.reference_doctype, row.reference_name)
			if key in seen:
				_sync(
					lambda dt=entry_doctype, n=row.name: frappe.delete_doc(
						dt, n, ignore_permissions=True, force=True
					),
					flag=flag,
				)
				removed += 1
			else:
				seen.add(key)
	return removed


@frappe.whitelist()
def sync_project_entries(project):
	frappe.has_permission("Project", "write", doc=project, throw=True)

	duplicates_removed = _dedupe_auto_entries(project)

	return {
		"cost_created": (
			_sync_missing_cost_entries(project)
			+ _sync_missing_petty_cash_entries(project)
			+ _sync_missing_stock_entry_cost_entries(project)
			+ _sync_missing_vehicle_log_cost_entries(project)
		),
		"billing_created": _sync_missing_billing_entries(project),
		"duplicates_removed": duplicates_removed,
	}


def _sync_missing_cost_entries(project):
	pi_names = frappe.db.sql_list(
		"""
		select name
		from `tabPurchase Invoice`
		where docstatus = 1
			and project = %s
			and ifnull(custom_rubrica, '') != ''
		""",
		project,
	)

	created = 0
	for name in pi_names:
		already_synced = frappe.db.exists(
			"Project Cost Entry",
			{"reference_doctype": "Purchase Invoice", "reference_name": name, "project": project},
		)
		if already_synced:
			continue
		create_cost_entries_from_purchase_invoice(frappe.get_doc("Purchase Invoice", name))
		created += 1
	return created


def _sync_missing_petty_cash_entries(project):
	po_names = frappe.db.sql_list(
		"""
		select name
		from `tabPurchase Order`
		where docstatus = 1
			and buying_mode = 'Petty Cash'
			and project = %s
			and ifnull(custom_rubrica, '') != ''
		""",
		project,
	)

	created = 0
	for name in po_names:
		already_synced = frappe.db.exists(
			"Project Cost Entry",
			{"reference_doctype": "Purchase Order", "reference_name": name, "project": project},
		)
		if already_synced:
			continue
		create_cost_entries_from_purchase_order(frappe.get_doc("Purchase Order", name))
		created += 1
	return created


def _sync_missing_stock_entry_cost_entries(project):
	se_names = frappe.get_all(
		"Stock Entry",
		filters={"docstatus": 1, "stock_entry_type": "Material Issue", "project": project},
		pluck="name",
	)

	created = 0
	for name in se_names:
		already_synced = frappe.db.exists(
			"Project Cost Entry",
			{"reference_doctype": "Stock Entry", "reference_name": name, "project": project},
		)
		if already_synced:
			continue
		create_cost_entries_from_stock_entry(frappe.get_doc("Stock Entry", name))
		created += 1
	return created


def _sync_missing_vehicle_log_cost_entries(project):
	vl_names = frappe.get_all(
		"Vehicle Log",
		filters={"docstatus": 1, "project": project},
		pluck="name",
	)

	created = 0
	for name in vl_names:
		already_synced = frappe.db.exists(
			"Project Cost Entry",
			{"reference_doctype": "Vehicle Log", "reference_name": name, "project": project},
		)
		if already_synced:
			continue
		create_cost_entries_from_vehicle_log(frappe.get_doc("Vehicle Log", name))
		created += 1
	return created


def _sync_missing_billing_entries(project):
	si_names = frappe.db.sql_list(
		"""
		select name
		from `tabSales Invoice`
		where docstatus = 1
			and project = %s
		""",
		project,
	)

	created = 0
	for name in si_names:
		already_synced = frappe.db.exists(
			"Project Billing Entry",
			{"reference_doctype": "Sales Invoice", "reference_name": name, "project": project},
		)
		if already_synced:
			continue
		create_billing_entries_from_sales_invoice(frappe.get_doc("Sales Invoice", name))
		created += 1
	return created
