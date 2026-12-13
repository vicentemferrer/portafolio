(() => {
	function getOrCreateToastStack() {
		let stack = document.querySelector('.admin-content > .toast-stack');
		if (!stack) {
			stack = document.createElement('div');
			stack.className = 'toast-stack';
			stack.setAttribute('aria-live', 'polite');
			const container = document.querySelector('.admin-content') || document.body;
			container.prepend(stack);
		}
		return stack;
	}

	const toastDismissHandlers = new WeakMap();

	function dismissToast(pill) {
		if (!pill || pill.dataset.leaving === '1') {
			return;
		}
		pill.dataset.leaving = '1';
		pill.classList.remove('is-visible');
		pill.classList.add('is-leaving');

		let removed = false;
		const cleanup = () => {
			if (removed) {
				return;
			}
			removed = true;
			pill.remove();
		};
		pill.addEventListener('transitionend', cleanup, { once: true });
		window.setTimeout(cleanup, 600);
	}

	function showToast(message, variant) {
		if (!message) {
			return;
		}
		const stack = getOrCreateToastStack();
		const activePills = Array.from(stack.children).filter(
			(el) => el.dataset.leaving !== '1',
		);
		if (activePills.length >= 3) {
			const oldest = activePills[0];
			const triggerDismiss = toastDismissHandlers.get(oldest);
			if (triggerDismiss) {
				triggerDismiss();
			} else {
				dismissToast(oldest);
			}
		}

		const pill = document.createElement('p');
		const alertClass =
			variant === 'error'
				? 'alert-error'
				: variant === 'warning'
					? 'alert-warning'
					: 'alert-status';
		pill.className = `alert ${alertClass} toast-pill toast-transition`;
		pill.setAttribute('role', variant === 'error' ? 'alert' : 'status');
		pill.textContent = message;
		stack.appendChild(pill);

		window.requestAnimationFrame(() => {
			window.requestAnimationFrame(() => {
				pill.classList.add('is-visible');
			});
		});

		let remainingMs = variant === 'error' ? 5200 : 4500;
		let startedAt = Date.now();
		let timerId = null;

		const clearTimer = () => {
			if (timerId !== null) {
				window.clearTimeout(timerId);
				timerId = null;
			}
		};

		const closeNow = () => {
			clearTimer();
			dismissToast(pill);
		};

		toastDismissHandlers.set(pill, closeNow);

		const scheduleDismiss = (delayMs) => {
			clearTimer();
			startedAt = Date.now();
			remainingMs = delayMs;
			timerId = window.setTimeout(closeNow, delayMs);
		};

		pill.addEventListener('mouseenter', () => {
			if (pill.dataset.leaving === '1') {
				return;
			}
			const elapsed = Date.now() - startedAt;
			remainingMs = Math.max(1200, remainingMs - elapsed);
			clearTimer();
		});

		pill.addEventListener('mouseleave', () => {
			if (pill.dataset.leaving === '1') {
				return;
			}
			scheduleDismiss(remainingMs);
		});

		pill.addEventListener('focusin', () => {
			if (pill.dataset.leaving === '1') {
				return;
			}
			const elapsed = Date.now() - startedAt;
			remainingMs = Math.max(1200, remainingMs - elapsed);
			clearTimer();
		});

		pill.addEventListener('focusout', () => {
			if (pill.dataset.leaving === '1') {
				return;
			}
			scheduleDismiss(remainingMs);
		});

		scheduleDismiss(remainingMs);
	}

	function updateInStatsCounters(count) {
		if (typeof count !== 'number' || !Number.isFinite(count)) {
			return;
		}
		const kpiWrap = document.getElementById('github-kpis-wrap');
		if (kpiWrap) {
			const cards = kpiWrap.querySelectorAll('.kpi-card');
			for (const card of cards) {
				const label = card.querySelector('.kpi-label');
				const value = card.querySelector('.kpi-value');
				if (label && value && label.textContent && label.textContent.includes('En métricas')) {
					value.textContent = String(count);
				}
			}
		}
		const chip = document.querySelector('[data-metric-count="in_stats"]');
		if (chip) {
			chip.textContent = `En métricas (${count})`;
		}
	}

	function updateNavInquiriesBadges(doc) {
		const freshLinks = doc.querySelectorAll('a.admin-nav-link[href="/dashboard/inquiries"]');
		const currentLinks = document.querySelectorAll('a.admin-nav-link[href="/dashboard/inquiries"]');
		if (freshLinks.length > 0 && currentLinks.length > 0) {
			const freshInner = freshLinks[0].innerHTML;
			for (const link of currentLinks) {
				link.innerHTML = freshInner;
			}
		}
	}

	async function refreshTargetsInPlace(targetIds, syncNavBadge) {
		if (!targetIds || targetIds.length === 0) {
			return;
		}
		const res = await fetch(window.location.href, {
			method: 'GET',
			credentials: 'same-origin',
			cache: 'no-store',
			headers: { 'X-Requested-With': 'fetch' },
		});
		if (!res.ok) {
			return;
		}
		const html = await res.text();
		const doc = new DOMParser().parseFromString(html, 'text/html');
		for (const id of targetIds) {
			const currentEl = document.getElementById(id);
			const freshEl = doc.getElementById(id);
			if (currentEl && freshEl) {
				currentEl.innerHTML = freshEl.innerHTML;
			}
		}
		if (syncNavBadge) {
			updateNavInquiriesBadges(doc);
		}
	}

	async function handleGithubToggleStats(form) {
		const btn = form.querySelector('button[type="submit"]');
		const nextInput = form.querySelector('input[name="next_val"]');
		const repoName = form.getAttribute('data-repo-name') || 'repositorio';
		if (!btn || !nextInput) {
			return;
		}

		btn.disabled = true;
		btn.setAttribute('aria-busy', 'true');

		try {
			const res = await fetch(form.getAttribute('action') || window.location.pathname, {
				method: 'POST',
				credentials: 'same-origin',
				headers: { Accept: 'application/json' },
				body: new FormData(form),
			});

			const data = await res.json().catch(() => null);
			if (!res.ok || !data || !data.ok) {
				showToast(
					(data && data.message) || 'No se pudo actualizar la inclusión en métricas.',
					'error',
				);
				return;
			}

			const included = Boolean(data.includeInLanguageStats);
			nextInput.value = included ? '0' : '1';
			btn.textContent = included ? 'Incluido' : 'Excluido';
			btn.classList.toggle('btn-secondary', included);
			btn.classList.toggle('btn-ghost', !included);
			btn.setAttribute(
				'aria-label',
				`${included ? 'Excluir' : 'Incluir'} ${repoName} en métricas`,
			);

			updateInStatsCounters(data.inLanguageStats);
			showToast(
				data.message || 'Inclusión del repositorio en métricas públicas actualizada.',
				'status',
			);

			const activeFilter = new URLSearchParams(window.location.search).get('filtro');
			if (activeFilter === 'in_stats' && !included) {
				await refreshTargetsInPlace(['github-repos-section'], false);
			}
		} catch {
			showToast('Error de conexión al actualizar las métricas del repositorio.', 'error');
		} finally {
			btn.disabled = false;
			btn.removeAttribute('aria-busy');
		}
	}

	async function handleGithubSync(form) {
		const clickedBtn = form.querySelector('button[type="submit"]');
		const allSyncButtons = Array.from(
			document.querySelectorAll('form[data-admin-async="github-sync"] button[type="submit"]'),
		);
		const labelEl = clickedBtn ? clickedBtn.querySelector('span') : null;
		const originalLabel = labelEl ? labelEl.textContent : '';

		for (const b of allSyncButtons) {
			b.disabled = true;
		}
		if (clickedBtn) {
			clickedBtn.setAttribute('aria-busy', 'true');
			clickedBtn.classList.add('is-spinning');
		}
		if (labelEl) {
			labelEl.textContent = 'Sincronizando...';
		}

		try {
			const res = await fetch(form.getAttribute('action') || '/dashboard/github/sync', {
				method: 'POST',
				credentials: 'same-origin',
				headers: { Accept: 'application/json' },
				body: new FormData(form),
			});

			const data = await res.json().catch(() => null);
			if (!data) {
				showToast('Respuesta inesperada al sincronizar con GitHub.', 'error');
				return;
			}

			await refreshTargetsInPlace(
				['github-kpis-wrap', 'github-repos-section', 'github-logs-section'],
				false,
			);

			if (!res.ok || !data.ok) {
				showToast(data.message || 'La sincronización falló.', 'error');
			} else if (data.status === 'partial') {
				showToast(data.message || 'Sincronización completada con advertencias.', 'warning');
			} else {
				showToast(data.message || 'Sincronización completada correctamente.', 'status');
			}
		} catch {
			showToast('Error de conexión al ejecutar la sincronización con GitHub.', 'error');
		} finally {
			const freshButtons = Array.from(
				document.querySelectorAll('form[data-admin-async="github-sync"] button[type="submit"]'),
			);
			for (const b of freshButtons) {
				if (!b.hasAttribute('data-config-disabled')) {
					b.disabled = false;
				}
				b.removeAttribute('aria-busy');
				b.classList.remove('is-spinning');
			}
			if (labelEl && document.contains(labelEl)) {
				labelEl.textContent = originalLabel;
			}
		}
	}

	async function handleGenericAdminForm(form) {
		const btn = form.querySelector('button[type="submit"]');
		const targetsAttr = form.getAttribute('data-refresh-targets') || '';
		const targetIds = targetsAttr
			.split(',')
			.map((id) => id.trim())
			.filter(Boolean);
		const syncNavBadge = form.hasAttribute('data-sync-nav-badge');
		const resetOnOk = form.hasAttribute('data-reset-on-ok');

		if (btn) {
			btn.disabled = true;
			btn.setAttribute('aria-busy', 'true');
		}

		try {
			const res = await fetch(form.getAttribute('action') || window.location.pathname, {
				method: 'POST',
				credentials: 'same-origin',
				headers: { Accept: 'application/json' },
				body: new FormData(form),
			});

			const data = await res.json().catch(() => null);
			if (!res.ok || !data || !data.ok) {
				showToast(
					(data && data.message) || 'No se pudieron guardar los cambios.',
					'error',
				);
				return;
			}

			if (resetOnOk) {
				form.reset();
			}
			await refreshTargetsInPlace(targetIds, syncNavBadge);
			showToast(data.message || 'Cambios guardados correctamente.', data.variant || 'status');
		} catch {
			showToast('Error de conexión al guardar los cambios.', 'error');
		} finally {
			if (btn && document.contains(btn)) {
				btn.disabled = false;
				btn.removeAttribute('aria-busy');
			}
		}
	}

	document.addEventListener('submit', (event) => {
		const form = event.target;
		if (!(form instanceof HTMLFormElement)) {
			return;
		}
		const mode = form.getAttribute('data-admin-async');
		if (!mode) {
			return;
		}
		event.preventDefault();
		if (mode === 'github-toggle-stats') {
			void handleGithubToggleStats(form);
		} else if (mode === 'github-sync') {
			void handleGithubSync(form);
		} else if (mode === 'refresh') {
			void handleGenericAdminForm(form);
		}
	});
})();
