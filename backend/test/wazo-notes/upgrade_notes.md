---
title: Upgrade notes
sidebar_position: 1
---

## 26.12 {#26-12}

- `wazo-webhookd` no longer delivers webhooks to non-public or stack addresses. To keep such
  subscriptions, list their hosts in the new `http_callback_allowed_hosts` option. See the
  [`wazo-webhookd` changelog](https://github.com/wazo-platform/wazo-webhookd/blob/master/CHANGELOG.md#2612).
- `wazo` directory sources no longer include sub-tenant users. To keep them, set
  `extra_search_params: {recurse: true}` on the source. See the
  [`wazo-dird` changelog](https://github.com/wazo-platform/wazo-dird/blob/master/CHANGELOG.md#2612).

## 26.11 {#26-11}

- The deprecated `subscribe_to_event_names` and `unsubscribe_from_event_names` methods of the
  `wazo-webhookd` bus consumer have been removed. Custom `wazo-webhookd` plugins must use
  `subscribe` and `unsubscribe` instead. See the
  [`wazo-webhookd` changelog](https://github.com/wazo-platform/wazo-webhookd/blob/master/CHANGELOG.md#2611).

## 26.10 {#26-10}

