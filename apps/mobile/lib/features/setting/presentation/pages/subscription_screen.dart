import 'dart:async';

import 'package:flutter/material.dart';
import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/core/presentation/learning_preferences_presentation.dart';
import 'package:halolang/core/presentation/widgets/app_scaffold.dart';
import 'package:halolang/features/setting/application/fetch_entitlement_use_case.dart';
import 'package:halolang/features/setting/domain/store_subscriptions.dart';

class SubscriptionScreen extends StatefulWidget {
  const SubscriptionScreen({
    required this.subscriptions,
    required this.fetchEntitlement,
    super.key,
  });

  final StoreSubscriptions? subscriptions;
  final FetchEntitlementUseCase fetchEntitlement;

  @override
  State<SubscriptionScreen> createState() => _SubscriptionScreenState();
}

class _SubscriptionScreenState extends State<SubscriptionScreen> {
  StreamSubscription<SubscriptionUpdate>? _updates;
  List<SubscriptionOffer> _offers = const [];
  Plan? _plan;
  SubscriptionUpdate? _status;
  bool _busy = false;
  bool _restorePending = false;
  bool _salesPaused = false;

  @override
  void initState() {
    super.initState();
    _updates = widget.subscriptions?.updates.listen((status) {
      if (!mounted) return;
      setState(() {
        _status = status;
        if (status != SubscriptionUpdate.pending) _restorePending = false;
      });
      if (status == SubscriptionUpdate.verified) unawaited(_refreshPlan());
    });
    unawaited(_load());
  }

  @override
  void dispose() {
    final updates = _updates;
    if (updates != null) unawaited(updates.cancel());
    super.dispose();
  }

  Future<void> _refreshPlan() async {
    final result = await widget.fetchEntitlement();
    if (!mounted) return;
    setState(
      () => _plan = switch (result) {
        Success(value: final value) => value,
        Failure() => null,
      },
    );
  }

  Future<void> _load() => _run(() async {
    await _refreshPlan();
    if (!mounted) return;
    final subscriptions = widget.subscriptions;
    if (subscriptions == null) {
      throw StoreSubscriptionFailure.unavailable;
    }
    final offers = await subscriptions.loadOffers();
    if (mounted) {
      setState(() {
        _offers = offers;
        _salesPaused = false;
      });
    }
  });

  Future<void> _run(Future<void> Function() action) async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      await action();
    } on StoreSubscriptionFailure catch (failure) {
      if (mounted) {
        setState(() {
          if (failure == StoreSubscriptionFailure.salesPaused) {
            _offers = const [];
            _salesPaused = true;
            _status = null;
          } else {
            _offers = const [];
            _salesPaused = false;
            _status = SubscriptionUpdate.unavailable;
          }
          _restorePending = false;
        });
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  void _startPurchase(Plan plan) {
    unawaited(
      _run(() async {
        setState(() => _status = SubscriptionUpdate.pending);
        await widget.subscriptions?.buy(plan);
      }),
    );
  }

  void _startRestore() {
    unawaited(
      _run(() async {
        setState(() {
          _restorePending = true;
          _status = SubscriptionUpdate.pending;
        });
        await widget.subscriptions?.restore();
      }),
    );
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final plan = _plan;
    final status = switch (_status) {
      SubscriptionUpdate.pending => l10n.subscriptionPending,
      SubscriptionUpdate.canceled => l10n.subscriptionCanceled,
      SubscriptionUpdate.verified => l10n.subscriptionVerified,
      SubscriptionUpdate.unverified => l10n.subscriptionUnverified,
      SubscriptionUpdate.unavailable => l10n.chatServiceUnavailable,
      null => null,
    };
    return AppScaffold(
      title: l10n.mockSubscription,
      backButton: true,
      child: ListView(
        padding: const EdgeInsets.fromLTRB(20, 8, 20, 24),
        children: [
          SectionTitle(l10n.mockContractStatus),
          Text(switch (plan) {
            Plan.free => l10n.mockFree,
            Plan.standard => l10n.mockStandard,
            Plan.premium => l10n.mockPremium,
            null => l10n.chatServiceUnavailable,
          }),
          if (status != null)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 12),
              child: Semantics(liveRegion: true, child: Text(status)),
            ),
          if (_busy) const LinearProgressIndicator(),
          if (_salesPaused) Text(l10n.subscriptionSalesPaused),
          SectionTitle(l10n.mockPlanDetail),
          Text(l10n.subscriptionChatConditions),
          for (final (itemPlan, label) in [
            (Plan.free, l10n.mockFree),
            (Plan.standard, l10n.mockStandard),
            (Plan.premium, l10n.mockPremium),
          ])
            ListTile(
              contentPadding: EdgeInsets.zero,
              title: Text(label),
              trailing: OutlinedButton(
                onPressed: () => Navigator.of(context).push(
                  MaterialPageRoute<void>(
                    builder: (_) => AppScaffold(
                      title: l10n.mockPlanDetail,
                      backButton: true,
                      child: ListView(
                        padding: const EdgeInsets.all(20),
                        children: [
                          Text(
                            label,
                            style: Theme.of(context).textTheme.titleLarge,
                          ),
                          for (final offer in _offers.where(
                            (offer) => offer.plan == itemPlan,
                          ))
                            Text(l10n.subscriptionMonthlyPrice(offer.price)),
                          if (itemPlan != Plan.free &&
                              plan == Plan.free &&
                              _offers.any((offer) => offer.plan == itemPlan))
                            FilledButton(
                              onPressed:
                                  _busy || _status == SubscriptionUpdate.pending
                                  ? null
                                  : () {
                                      Navigator.pop(context);
                                      _startPurchase(itemPlan);
                                    },
                              child: Text(l10n.mockPurchase),
                            ),
                          if (_salesPaused) Text(l10n.subscriptionSalesPaused),
                        ],
                      ),
                    ),
                  ),
                ),
                child: Text(l10n.mockViewDetails),
              ),
            ),
          for (final offer in _offers)
            ListTile(
              contentPadding: EdgeInsets.zero,
              title: Text(
                offer.plan == Plan.standard
                    ? l10n.mockStandard
                    : l10n.mockPremium,
              ),
              subtitle: Text(l10n.subscriptionMonthlyPrice(offer.price)),
            ),
          Text(l10n.mockRenewalNotice),
          TextButton(
            onPressed: _busy || widget.subscriptions == null
                ? null
                : _startRestore,
            child: Text(l10n.mockRestore),
          ),
          if (_restorePending && !_busy) Text(l10n.subscriptionRestoreWaiting),
          TextButton(
            onPressed: _busy ? null : _load,
            child: Text(l10n.chatRetry),
          ),
        ],
      ),
    );
  }
}
