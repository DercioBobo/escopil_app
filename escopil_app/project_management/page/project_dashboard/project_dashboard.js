frappe.pages['project-dashboard'].on_page_load = function (wrapper) {
	var page = frappe.ui.make_app_page({
		parent: wrapper,
		title: 'Project Dashboard',
		single_column: true
	});

	frappe.require('/assets/escopil_app/css/project_dashboard.css', () => {
		frappe.project_dashboard = new ProjectDashboard(page);
	});
};

frappe.pages['project-dashboard'].on_page_show = function () {
	if (frappe.project_dashboard) {
		frappe.project_dashboard.check_route_options();
	}
};

class ProjectDashboard {
	constructor(page) {
		this.page = page;
		this.setup();
	}

	setup() {
		$(this.page.body).html(`
			<div class="project-dashboard">
				<div class="pd-filter-bar"></div>
				<div class="pd-content"></div>
			</div>
		`);

		this.$wrapper = $(this.page.body).find('.project-dashboard');
		this.$content = this.$wrapper.find('.pd-content');

		this.project_control = frappe.ui.form.make_control({
			parent: this.$wrapper.find('.pd-filter-bar').get(0),
			df: {
				fieldtype: 'Link',
				fieldname: 'project',
				label: 'Projeto',
				options: 'Project',
				get_query: () => ({ filters: { custom_cost_control_enabled: 1 } }),
				onchange: () => {
					const project = this.project_control.get_value();
					if (project) {
						this.load(project);
					} else {
						this.render_empty();
					}
				}
			},
			render_input: true,
		});
		this.project_control.refresh();

		this.page.add_inner_button(__('Voltar ao Projeto'), () => {
			const project = this.project_control.get_value();
			if (project) {
				frappe.set_route('Form', 'Project', project);
			} else {
				window.history.back();
			}
		});

		this.page.add_inner_button(__('Atualizar'), () => {
			const project = this.project_control.get_value();
			if (project) {
				this.load(project);
			}
		});

		if (!this.check_route_options()) {
			this.render_empty();
		}
	}

	// consumes frappe.route_options.project so a "Painel de Orçamento" button
	// on the Project form can deep-link straight into this page
	check_route_options() {
		const options = frappe.route_options;
		if (options && options.project) {
			frappe.route_options = null;
			this.project_control.set_value(options.project);
			return true;
		}
		return false;
	}

	render_empty() {
		this.$content.html(`
			<div class="pd-empty">Selecione um Projeto para ver o painel de orçamento.</div>
		`);
	}

	load(project) {
		this.project = project;
		frappe.call({
			method: 'escopil_app.project_management.page.project_dashboard.project_dashboard.get_dashboard_data',
			args: { project, include_unbudgeted: this.include_unbudgeted ? 1 : 0 },
			freeze: true,
			callback: (r) => {
				if (r.message) {
					this.render(r.message);
				}
			}
		});
	}

	// variance = actual vs. the rubrica's own monthly forecast. Any excess over
	// the forecast is flagged in vivid red (pd-flag-bad); comfortably under
	// budget keeps the soft green heat tint, alpha scaling with severity
	variance_class(actual, forecast, month_key) {
		// a month still to come is not "under budget", it just hasn't happened
		if (!this.is_elapsed(month_key) && actual <= (forecast || 0)) {
			return { cls: '', alpha: 0 };
		}
		if (!forecast) {
			return actual ? { cls: 'pd-flag-bad', alpha: 0 } : { cls: '', alpha: 0 };
		}
		const ratio = actual / forecast;
		if (ratio > 1) {
			return { cls: 'pd-flag-bad', alpha: 0 };
		}
		if (ratio <= 0.9) {
			const severity = Math.min((0.9 - ratio) / 0.9, 1);
			return { cls: 'pd-variance-under', alpha: 0.08 + severity * 0.18 };
		}
		return { cls: '', alpha: 0 };
	}

	// months after the current one haven't happened yet — no "ok"/"short"
	// verdict for them, otherwise every future month would read as green
	// costs (nothing spent) or red billing (nothing invoiced)
	is_elapsed(month_key) {
		return month_key <= frappe.datetime.get_today().slice(0, 7);
	}

	// total cost vs. the summed monthly forecast: red if exceeded, green if not
	cost_total_class(actual, forecast, month_key) {
		if (actual > (forecast || 0)) return 'pd-flag-bad';
		if (this.is_elapsed(month_key) && actual) return 'pd-flag-good';
		return '';
	}

	// billing is inverted vs. cost: any shortfall vs. the monthly billing
	// target is red, meeting/exceeding it is green
	billing_class(actual, forecast, month_key) {
		if (!this.is_elapsed(month_key)) {
			return actual ? 'pd-flag-good' : '';
		}
		if (actual < (forecast || 0)) return 'pd-flag-bad';
		return actual ? 'pd-flag-good' : '';
	}

	// amounts carry no currency symbol; currency_note() states it once instead
	format_amount(v) {
		return format_number(v || 0, null, 2);
	}

	currency_note() {
		const currency = frappe.boot.sysdefaults.currency || 'MZN';
		return `<div class="pd-currency-note">${__('Todos os valores em {0}', [frappe.utils.escape_html(currency)])}</div>`;
	}

	render(data) {
		const fmt = (v) => this.format_amount(v);
		const pct = (v) => (v || 0).toFixed(1) + '%';
		// ledger cells: zero is a quiet dash, so real values stand out
		const dash = '<span class="pd-zero">—</span>';
		const cell = (v) => Math.abs(v || 0) < 0.005 ? dash : fmt(v);
		const cell_pct = (v) => Math.abs(v || 0) < 0.05 ? dash : pct(v);
		// a real button makes the value reachable by keyboard; its click bubbles
		// to the handler on the cell, which stays clickable as a whole
		const link = (content, clickable) => clickable
			? `<button type="button" class="pd-cell-btn" title="${__('Ver detalhes')}">${content}</button>`
			: content;
		const months = data.months;
		const n_months = months.length || 1;

		this._data = data;
		this._month_labels = {};
		months.forEach((m) => { this._month_labels[m.key] = m.label; });

		const total_cost = months.reduce((s, m) => s + (data.totals[m.key] || 0), 0);
		const total_committed = months.reduce((s, m) => s + (data.committed[m.key] || 0), 0);
		const total_billing = months.reduce((s, m) => s + (data.billing[m.key] || 0), 0);
		const total_billing_forecast = months.reduce((s, m) => s + (data.billing_forecast[m.key] || 0), 0);
		const total_margin = total_billing - total_cost;
		const total_margin_pct = total_billing ? (total_margin / total_billing * 100) : 0;
		const budget_total = (data.total_forecast || 0) * n_months;

		// to-date comparisons for the strip colours (elapsed months only)
		const elapsed = months.filter(m => this.is_elapsed(m.key));
		const budget_to_date = (data.total_forecast || 0) * elapsed.length;
		const billing_forecast_to_date = elapsed.reduce((s, m) => s + (data.billing_forecast[m.key] || 0), 0);
		const to_date = (by_month) => elapsed.reduce((s, m) => s + (by_month[m.key] || 0), 0);
		const cost_to_date = to_date(data.totals);
		const billing_to_date = to_date(data.billing);
		const margin_to_date = billing_to_date - cost_to_date;
		const cost_flag = cost_to_date > budget_to_date ? 'is-negative' : (total_cost ? 'is-positive' : '');
		const billing_flag = billing_to_date < billing_forecast_to_date ? 'is-negative' : (total_billing ? 'is-positive' : '');

		// share of the whole period, then of what was planned up to this month —
		// the second is what the card's colour is based on
		const progress = (total, planned, actual_to_date, planned_to_date) => [
			planned ? `${pct(total / planned * 100)} do total` : '',
			planned_to_date ? `${pct(actual_to_date / planned_to_date * 100)} do previsto até este mês` : '',
		].filter(Boolean).join(' · ') || '—';

		const balance_cell = (balance) =>
			`<td class="text-right ${balance < 0 ? 'pd-balance-over' : 'pd-balance-ok'}" data-col="balance">${fmt(balance)}</td>`;

		const strip = `
			<div class="pd-strip">
				<div class="pd-stat">
					<span class="pd-stat-label">Orçamento do Período</span>
					<span class="pd-stat-value">${fmt(budget_total)}</span>
					<span class="pd-stat-sub">&nbsp;</span>
				</div>
				<div class="pd-stat">
					<span class="pd-stat-label">Custos Reais</span>
					<span class="pd-stat-value ${cost_flag}">${fmt(total_cost)}</span>
					<span class="pd-stat-sub">${progress(total_cost, budget_total, cost_to_date, budget_to_date)}</span>
				</div>
				<div class="pd-stat">
					<span class="pd-stat-label">Custos Comprometidos</span>
					<span class="pd-stat-value">${fmt(total_committed)}</span>
					<span class="pd-stat-sub">Encomendado c/ IVA, ainda não faturado</span>
				</div>
				<div class="pd-stat">
					<span class="pd-stat-label">Previsão de Faturação</span>
					<span class="pd-stat-value">${fmt(total_billing_forecast)}</span>
					<span class="pd-stat-sub">&nbsp;</span>
				</div>
				<div class="pd-stat">
					<span class="pd-stat-label">Valor Faturado</span>
					<span class="pd-stat-value ${billing_flag}">${fmt(total_billing)}</span>
					<span class="pd-stat-sub">${progress(total_billing, total_billing_forecast, billing_to_date, billing_forecast_to_date)}</span>
				</div>
				<div class="pd-stat">
					<span class="pd-stat-label">Margem</span>
					<span class="pd-stat-value ${total_margin >= 0 ? 'is-positive' : 'is-negative'}">${fmt(total_margin)}</span>
					<span class="pd-stat-sub">${pct(total_margin_pct)}</span>
				</div>
			</div>
		`;

		// the pin choice is shared by all users, so only managers get the button
		const pin_btn = (column, label) => data.can_edit_pins
			? `<button type="button" class="pd-pin-btn" data-column="${column}" data-label="${label}">
					<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M5 1.5h6l-1 1.5v4l2.5 2.5h-9L6 7V3L5 1.5zM8 9.5v5" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" stroke-linecap="round"/></svg>
				</button>`
			: '';

		const head = `
			<tr>
				<th class="pd-col-rubrica">Rubrica</th>
				<th class="text-right" data-col="forecast">Previsão Mensal${pin_btn('forecast', 'Previsão Mensal')}</th>
				<th class="text-right" data-col="weight">Peso${pin_btn('weight', 'Peso')}</th>
				<th class="text-right" data-col="accumulated" title="Custos reais até ao mês atual, inclusive">Acumulado${pin_btn('accumulated', 'Acumulado')}</th>
				<th class="text-right" data-col="balance" title="Previsão até ao mês atual, inclusive, menos o acumulado">Saldo${pin_btn('balance', 'Saldo')}</th>
				${months.map(m => `<th class="text-right">${frappe.utils.escape_html(m.label)}</th>`).join('')}
			</tr>
		`;

		const unbudgeted = data.rubricas.filter(r => !r.in_budget);
		const row_class = (r) => r.in_budget
			? ''
			: ` class="pd-row-unbudgeted${r === unbudgeted[0] ? ' pd-first-unbudgeted' : ''}"`;

		const body = data.rubricas.map(r => `
			<tr${row_class(r)}>
				<td class="pd-col-rubrica">${frappe.utils.escape_html(r.rubrica)}${r.in_budget ? '' : '<span class="pd-unbudgeted">Fora do orçamento</span>'}</td>
				<td class="text-right" data-col="forecast">${cell(r.monthly_forecast)}</td>
				<td class="text-right" data-col="weight">
					<div class="pd-weight">
						<span>${cell_pct(r.weight * 100)}</span>
						<span class="pd-weight-bar"><span style="width:${Math.min(r.weight * 100, 100)}%"></span></span>
					</div>
				</td>
				<td class="text-right" data-col="accumulated">${cell(to_date(r.actuals))}</td>
				${balance_cell(r.monthly_forecast * elapsed.length - to_date(r.actuals))}
				${months.map(m => {
					const actual = r.actuals[m.key] || 0;
					const committed = (r.committed && r.committed[m.key]) || 0;
					const v = this.variance_class(actual, r.monthly_forecast, m.key);
					const style = v.cls ? ` style="--pd-alpha:${v.alpha}"` : '';
					const committed_sub = committed
						? `<button type="button" class="pd-cell-btn pd-cell-committed pd-drill-committed" title="${__('Ver detalhes')}" data-month="${m.key}" data-rubrica="${frappe.utils.escape_html(r.rubrica)}">+${fmt(committed)} comp.</button>`
						: '';
					const cls = `text-right ${v.cls}${actual ? ' pd-drill' : ''}`.trim();
					const drill = actual
						? ` data-kind="cost" data-month="${m.key}" data-rubrica="${frappe.utils.escape_html(r.rubrica)}"`
						: '';
					return `<td class="${cls}"${drill}${style}>${link(cell(actual), actual)}${committed_sub}</td>`;
				}).join('')}
			</tr>
		`).join('');

		const total_row = `
			<tr class="pd-row-total">
				<td class="pd-col-rubrica text-left">Total de Custos</td>
				<td class="text-right" data-col="forecast">${cell(data.total_forecast)}</td>
				<td data-col="weight"></td>
				<td class="text-right" data-col="accumulated">${cell(cost_to_date)}</td>
				${balance_cell(budget_to_date - cost_to_date)}
				${months.map(m => {
					const val = data.totals[m.key] || 0;
					const flag = this.cost_total_class(val, data.total_forecast, m.key);
					const cls = `text-right ${flag}${val ? ' pd-drill' : ''}`.trim();
					const drill = val ? ` data-kind="cost_total" data-month="${m.key}"` : '';
					return `<td class="${cls}"${drill}>${link(cell(val), val)}</td>`;
				}).join('')}
			</tr>
		`;

		const committed_row = `
			<tr class="pd-row-committed">
				<td class="pd-col-rubrica text-left">Custos Comprometidos</td>
				<td data-col="forecast"></td>
				<td data-col="weight"></td>
				<td class="text-right" data-col="accumulated">${cell(to_date(data.committed))}</td>
				<td data-col="balance"></td>
				${months.map(m => {
					const val = data.committed[m.key] || 0;
					const cls = val ? 'text-right pd-drill' : 'text-right';
					const drill = val ? ` data-kind="committed" data-month="${m.key}"` : '';
					return `<td class="${cls}"${drill}>${link(cell(val), val)}</td>`;
				}).join('')}
			</tr>
		`;

		const billing_forecast_row = `
			<tr class="pd-row-billing-forecast">
				<td class="pd-col-rubrica text-left">Previsão de Faturação</td>
				<td data-col="forecast"></td>
				<td data-col="weight"></td>
				<td class="text-right" data-col="accumulated">${cell(billing_forecast_to_date)}</td>
				<td data-col="balance"></td>
				${months.map(m => `<td class="text-right pd-drill-calc" data-kind="billing_forecast" data-month="${m.key}">${link(cell(data.billing_forecast[m.key]), true)}</td>`).join('')}
			</tr>
		`;

		const billing_row = `
			<tr class="pd-row-billing">
				<td class="pd-col-rubrica text-left">Valor Faturado</td>
				<td data-col="forecast"></td>
				<td data-col="weight"></td>
				<td class="text-right" data-col="accumulated">${cell(billing_to_date)}</td>
				<td data-col="balance"></td>
				${months.map(m => {
					const actual = data.billing[m.key] || 0;
					const flag = this.billing_class(actual, data.billing_forecast[m.key], m.key);
					const cls = `text-right ${flag}${actual ? ' pd-drill' : ''}`.trim();
					const drill = actual ? ` data-kind="billing" data-month="${m.key}"` : '';
					return `<td class="${cls}"${drill}>${link(cell(actual), actual)}</td>`;
				}).join('')}
			</tr>
		`;

		const margin_row = `
			<tr class="pd-row-margin">
				<td class="pd-col-rubrica text-left">Margem</td>
				<td data-col="forecast"></td>
				<td data-col="weight"></td>
				<td class="text-right" data-col="accumulated">${cell(margin_to_date)}</td>
				<td data-col="balance"></td>
				${months.map(m => {
					const margin = data.margin[m.key] || 0;
					const cls = margin > 0 ? 'pd-variance-under' : (margin < 0 ? 'pd-variance-over' : '');
					const drillable = (data.billing[m.key] || data.totals[m.key]) ? ' pd-drill-calc' : '';
					const drill = drillable ? ` data-kind="margin" data-month="${m.key}"` : '';
					return `<td class="text-right ${cls}${drillable}"${drill}>${link(cell(margin), drillable)}</td>`;
				}).join('')}
			</tr>
		`;

		const margin_pct_row = `
			<tr class="pd-row-margin-pct">
				<td class="pd-col-rubrica text-left">Margem %</td>
				<td data-col="forecast"></td>
				<td data-col="weight"></td>
				<td class="text-right" data-col="accumulated">${cell_pct(billing_to_date ? margin_to_date / billing_to_date * 100 : 0)}</td>
				<td data-col="balance"></td>
				${months.map(m => {
					const v = data.margin_pct[m.key] || 0;
					const cls = v > 0 ? 'pd-variance-under' : (v < 0 ? 'pd-variance-over' : '');
					const drillable = (data.billing[m.key] || data.totals[m.key]) ? ' pd-drill-calc' : '';
					const drill = drillable ? ` data-kind="margin_pct" data-month="${m.key}"` : '';
					return `<td class="text-right ${cls}${drillable}"${drill}>${link(cell_pct(v), drillable)}</td>`;
				}).join('')}
			</tr>
		`;

		const outside = data.out_of_period || {};
		const outside_parts = [
			outside.cost ? `${fmt(outside.cost)} em custos` : '',
			outside.billing ? `${fmt(outside.billing)} em faturação` : '',
		].filter(Boolean);
		// part of the "fora do orçamento" view: hidden while the option is off
		const outside_warning = data.include_unbudgeted && outside_parts.length
			? `<div class="pd-warning" role="status">Não incluído neste painel: ${outside_parts.join(' e ')}, com data fora do período do projeto. Reveja as datas dos lançamentos ou as datas previstas do projeto.
				<button type="button" class="pd-cell-btn pd-show-outside">${__('Ver lançamentos')}</button></div>`
			: '';

		// says what ticking the option changed, including when it changed nothing
		const unbudgeted_cost = unbudgeted.reduce(
			(sum, r) => sum + months.reduce((s, m) => s + (r.actuals[m.key] || 0), 0), 0
		);
		const unbudgeted_note = !data.include_unbudgeted ? '' : `
			<div class="pd-unbudgeted-note" role="status">${unbudgeted.length
				? `Abaixo da linha tracejada: ${unbudgeted.length} rubrica(s) fora do orçamento, com ${fmt(unbudgeted_cost)} somados aos custos.`
				: 'Este projeto não tem rubricas fora do orçamento no período. A tabela e os totais não mudam.'}</div>`;

		this.$content.html(`
			<div class="pd-fade">
				${this.currency_note()}
				${strip}
				${outside_warning}
				<div class="pd-ledger-head">
					<h6 class="pd-eyebrow">Rubricas do Orçamento</h6>
					<label class="pd-option" title="Mostra e soma aos custos e à margem as rubricas sem linha no orçamento">
						<input type="checkbox" class="pd-include-unbudgeted"${data.include_unbudgeted ? ' checked' : ''}>
						Mostrar rubricas fora do orçamento
					</label>
				</div>
				${unbudgeted_note}
				<div class="pd-table-wrap">
					<table class="pd-ledger pd-ledger-pinnable">
						<thead>${head}</thead>
						<tbody>${body}${total_row}${committed_row}${billing_forecast_row}${billing_row}${margin_row}${margin_pct_row}</tbody>
					</table>
				</div>
			</div>
		`);

		this.$content.find('.pd-show-outside').on('click', () => this.show_out_of_period());
		this.$content.find('.pd-include-unbudgeted').on('change', (e) => {
			this.include_unbudgeted = e.currentTarget.checked;
			this.load(this.project);
		});

		this.setup_pins();
		this.focus_current_month(months);

		this.$content.find('td.pd-drill').on('click', (e) => {
			const $td = $(e.currentTarget);
			this.show_breakdown($td.attr('data-kind'), $td.attr('data-month'), $td.attr('data-rubrica') || null);
		});

		// the "+X comp." note drills the committed value for that one rubrica,
		// not the whole month — stop the click reaching the cost cell behind it
		this.$content.find('.pd-drill-committed').on('click', (e) => {
			e.stopPropagation();
			const $s = $(e.currentTarget);
			this.show_breakdown('committed', $s.attr('data-month'), $s.attr('data-rubrica'));
		});

		// derived cells (previsão de faturação / margem / margem %) have no source docs —
		// clicking them shows how the number is computed
		this.$content.find('td.pd-drill-calc').on('click', (e) => {
			const $td = $(e.currentTarget);
			this.show_computation($td.attr('data-kind'), $td.attr('data-month'));
		});
	}

	// highlight the current month and open the ledger with it next to the
	// pinned columns; projects not running today keep the first month in view
	focus_current_month(months) {
		const today_key = frappe.datetime.get_today().slice(0, 7);
		const month_index = months.findIndex((m) => m.key === today_key);
		if (month_index < 0) return;

		const $table = this.$content.find('.pd-ledger-pinnable');
		const headers = $table.find('thead th').get();
		const column = headers.length - months.length + month_index;
		$table.find('tr').each((_, tr) => $(tr).children().eq(column).addClass('pd-current-month'));

		$table.parent().scrollLeft(headers[column].offsetLeft - this.pinned_width($table));
	}

	pinned_width($table) {
		return $table.find('thead th').get()
			.filter((th) => getComputedStyle(th).position === 'sticky')
			.reduce((sum, th) => sum + th.offsetWidth, 0);
	}

	setup_pins() {
		this.apply_pins();

		// each pinned column sits at the summed width of the pinned ones before
		// it, so re-measure whenever a header cell changes size
		if (this._pin_observer) this._pin_observer.disconnect();
		this._pin_observer = new ResizeObserver(() => this.position_pins());
		this.$content
			.find('.pd-ledger-pinnable thead th.pd-col-rubrica, .pd-ledger-pinnable thead th[data-col]')
			.each((_, th) => this._pin_observer.observe(th));

		this.$content.find('.pd-pin-btn').on('click', (e) => {
			const $btn = $(e.currentTarget);
			const column = $btn.attr('data-column');
			const pinned = !this._data.pinned_columns.includes(column);
			frappe.call({
				method: 'escopil_app.project_management.page.project_dashboard.project_dashboard.set_column_pin',
				args: { column, pinned: pinned ? 1 : 0 },
				btn: $btn,
				callback: (r) => {
					if (!r.message) return;
					this._data.pinned_columns = r.message;
					this.apply_pins();
					frappe.show_alert({
						message: pinned ? __('Coluna fixada para todos') : __('Coluna solta para todos'),
						indicator: 'green',
					});
				},
			});
		});
	}

	apply_pins() {
		const pinned = this._data.pinned_columns;
		const $table = this.$content.find('.pd-ledger-pinnable');

		['forecast', 'weight', 'accumulated', 'balance'].forEach((column) => {
			$table.find(`[data-col="${column}"]`)
				.toggleClass('pd-pinned', pinned.includes(column))
				.toggleClass('pd-pin-edge', pinned[pinned.length - 1] === column);
		});
		$table.find('.pd-col-rubrica').toggleClass('pd-pin-edge', !pinned.length);

		$table.find('.pd-pin-btn').each((_, btn) => {
			const $btn = $(btn);
			const is_pinned = pinned.includes($btn.attr('data-column'));
			const action = is_pinned ? __('Soltar coluna para todos') : __('Fixar coluna para todos');
			$btn.attr({
				'aria-pressed': String(is_pinned),
				'aria-label': `${action}: ${$btn.attr('data-label')}`,
				title: action,
			});
		});

		this.position_pins();
	}

	position_pins() {
		const $table = this.$content.find('.pd-ledger-pinnable');
		if (!$table.length) return;
		const width = (selector) => $table.find(`thead ${selector}`).get(0).getBoundingClientRect().width;

		let left = width('.pd-col-rubrica');
		this._data.pinned_columns.forEach((column) => {
			// rounded down so no sliver of a scrolling month shows between columns
			$table.find(`[data-col="${column}"]`).css('left', `${Math.floor(left)}px`);
			left += width(`[data-col="${column}"]`);
		});

		// keeps a keyboard-focused cell from ending up hidden behind the pins
		$table.parent().css('scroll-padding-left', `${this.pinned_width($table)}px`);
	}

	show_computation(kind, month) {
		const data = this._data;
		if (!data) return;
		const fmt = (v) => this.format_amount(v);
		const pct = (v) => (v || 0).toFixed(1) + '%';
		const ml = (this._month_labels && this._month_labels[month]) || month;

		let title;
		let lines;
		let result;

		if (kind === 'billing_forecast') {
			const is_override = data.billing_forecast_is_override && data.billing_forecast_is_override[month];
			title = `${__('Previsão de Faturação')} · ${ml}`;
			lines = [[__('Previsão mensal padrão (do Projeto)'), fmt(data.billing_forecast_default)]];
			if (is_override) {
				lines.push([__('Ajuste mensal para {0}', [ml]), fmt(data.billing_forecast[month])]);
			}
			lines.push([__('Aplicado a este mês'), is_override ? __('Ajuste mensal') : __('Valor padrão')]);
			result = [__('Previsão de Faturação'), fmt(data.billing_forecast[month])];
		} else if (kind === 'margin') {
			title = `${__('Margem')} · ${ml}`;
			lines = [
				[__('Valor Faturado'), fmt(data.billing[month])],
				[__('(−) Custos Reais'), fmt(data.totals[month])],
			];
			result = [__('Margem'), fmt(data.margin[month])];
		} else if (kind === 'margin_pct') {
			title = `${__('Margem %')} · ${ml}`;
			lines = [
				[__('Margem'), fmt(data.margin[month])],
				[__('(÷) Valor Faturado'), fmt(data.billing[month])],
			];
			result = [__('Margem %'), pct(data.margin_pct[month])];
		} else {
			return;
		}

		const body = lines.map(([label, value]) => `
			<tr>
				<td class="text-left">${frappe.utils.escape_html(label)}</td>
				<td class="text-right">${frappe.utils.escape_html(String(value))}</td>
			</tr>`).join('');

		const dialog = new frappe.ui.Dialog({
			title,
			fields: [{ fieldtype: 'HTML', fieldname: 'body' }],
		});
		this._solidify_modal(dialog);
		dialog.fields_dict.body.$wrapper.html(`
			<div class="project-dashboard pd-breakdown">
				<div class="pd-breakdown-scroll">
					<table class="pd-ledger pd-ledger-compact pd-breakdown-table">
						<tbody>${body}</tbody>
						<tfoot>
							<tr class="pd-row-total">
								<td class="text-left">${frappe.utils.escape_html(result[0])}</td>
								<td class="text-right">${frappe.utils.escape_html(String(result[1]))}</td>
							</tr>
						</tfoot>
					</table>
				</div>
				${this.currency_note()}
			</div>
		`);
		dialog.show();
	}

	// some themes leave .modal-content / .modal-body transparent, which lets the
	// ledger behind bleed through the breakdown table — force an opaque surface
	_solidify_modal(dialog) {
		dialog.$wrapper
			.find('.modal-content, .modal-body')
			.css('background-color', 'var(--card-bg, var(--bg-color, #fff))');
	}

	show_breakdown(kind, month, rubrica) {
		frappe.call({
			method: 'escopil_app.project_management.page.project_dashboard.project_dashboard.get_cell_breakdown',
			args: {
				project: this.project,
				kind,
				month: `${month}-01`,
				rubrica,
				include_unbudgeted: this._data.include_unbudgeted ? 1 : 0,
			},
			freeze: true,
			callback: (r) => {
				if (r.message) {
					this.render_breakdown_dialog(kind, month, rubrica, r.message);
				}
			},
		});
	}

	show_out_of_period() {
		frappe.call({
			method: 'escopil_app.project_management.page.project_dashboard.project_dashboard.get_out_of_period_entries',
			args: { project: this.project },
			freeze: true,
			callback: (r) => {
				if (r.message) this.render_out_of_period_dialog(r.message);
			},
		});
	}

	render_out_of_period_dialog(payload) {
		const section = (title, data, options) => data.rows.length
			? `<h6 class="pd-eyebrow pd-breakdown-heading">${title}</h6>
				<div class="pd-breakdown-scroll">${this.breakdown_table(data, options)}</div>`
			: '';
		const day = (date) => frappe.datetime.str_to_user(date);

		this.open_breakdown_dialog(__('Lançamentos fora do período do projeto'), `
			<p class="pd-breakdown-intro">O painel cobre de ${day(payload.first_day)} a ${day(payload.last_day)}. Estes lançamentos têm data fora desse período e não entram na tabela nem nos totais.</p>
			${section(__('Custos'), payload.cost, { show_rubrica: true, party_label: __('Fornecedor') })}
			${section(__('Faturação'), payload.billing, { show_rubrica: false, party_label: __('Cliente') })}
			${this.currency_note()}
		`);
	}

	render_breakdown_dialog(kind, month, rubrica, payload) {
		const KIND_LABEL = {
			cost: __('Custos'),
			cost_total: __('Total de Custos'),
			billing: __('Valor Faturado'),
			committed: __('Custos Comprometidos'),
		};
		const month_label = (this._month_labels && this._month_labels[month]) || month;
		const title = [KIND_LABEL[kind] || kind, rubrica, month_label].filter(Boolean).join(' · ');
		const table = this.breakdown_table(payload, {
			show_rubrica: kind === 'cost_total',
			party_label: kind === 'billing' ? __('Cliente') : __('Fornecedor'),
		});
		const note = (payload.rows || []).length ? this.currency_note() : '';
		this.open_breakdown_dialog(title, `<div class="pd-breakdown-scroll">${table}</div>${note}`);
	}

	breakdown_table(payload, { show_rubrica, party_label }) {
		const fmt = (v) => this.format_amount(v);
		const rows = payload.rows || [];
		const span = show_rubrica ? 5 : 4;

		let table;
		if (!rows.length) {
			table = `<div class="pd-empty pd-empty-inline">${__('Sem lançamentos.')}</div>`;
		} else {
			const tbody = rows.map((row) => {
				const doc_cell = row.docname
					? `<a class="pd-drill-link" data-doctype="${frappe.utils.escape_html(row.doctype || '')}" data-docname="${frappe.utils.escape_html(row.docname)}">${frappe.utils.escape_html(row.docname)}</a>`
					: __('Manual');
				const note = row.note
					? `<tr class="pd-note-row"><td colspan="${span + 1}">${frappe.utils.escape_html(row.note)}</td></tr>`
					: '';
				return `
					<tr>
						<td class="text-left">${frappe.datetime.str_to_user(row.date)}</td>
						${show_rubrica ? `<td class="text-left">${frappe.utils.escape_html(row.rubrica || '')}</td>` : ''}
						<td class="text-left">${doc_cell}</td>
						<td class="text-left">${frappe.utils.escape_html(row.party || '')}</td>
						<td class="text-left">${frappe.utils.escape_html(row.origem || '')}</td>
						<td class="text-right">${fmt(row.amount)}</td>
					</tr>${note}`;
			}).join('');

			table = `
				<table class="pd-ledger pd-ledger-compact pd-breakdown-table">
					<thead>
						<tr>
							<th class="text-left">${__('Data')}</th>
							${show_rubrica ? `<th class="text-left">${__('Rubrica')}</th>` : ''}
							<th class="text-left">${__('Documento')}</th>
							<th class="text-left">${party_label}</th>
							<th class="text-left">${__('Origem')}</th>
							<th class="text-right">${__('Valor')}</th>
						</tr>
					</thead>
					<tbody>${tbody}</tbody>
					<tfoot>
						<tr class="pd-row-total">
							<td class="text-left" colspan="${span}">${__('Total')}</td>
							<td class="text-right">${fmt(payload.total)}</td>
						</tr>
					</tfoot>
				</table>`;
		}
		return table;
	}

	open_breakdown_dialog(title, content) {
		const dialog = new frappe.ui.Dialog({
			title,
			size: 'large',
			fields: [{ fieldtype: 'HTML', fieldname: 'body' }],
		});
		this._solidify_modal(dialog);
		dialog.fields_dict.body.$wrapper.html(`<div class="project-dashboard pd-breakdown">${content}</div>`);
		dialog.$wrapper.find('.pd-drill-link').on('click', (e) => {
			const $a = $(e.currentTarget);
			frappe.set_route('Form', $a.data('doctype'), $a.data('docname'));
			dialog.hide();
		});
		dialog.show();
	}
}
