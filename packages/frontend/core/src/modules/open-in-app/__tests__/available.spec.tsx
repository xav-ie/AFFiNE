/**
 * @vitest-environment happy-dom
 */
import { getOrCreateI18n, I18nextProvider } from '@affine/i18n';
import { cleanup, render, screen } from '@testing-library/react';
import { Framework, FrameworkRoot, MemoryMemento } from '@toeverything/infra';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { OpenInAppCard } from '../../app-sidebar/views/open-in-app-card';
import { GlobalState } from '../../storage';
import { OpenInAppService, OpenLinkMode } from '../services';

const DOC_URL = '/workspace/cloud-workspace/some-doc';

function setup(openInApp: boolean) {
  BUILD_CONFIG.openInApp = openInApp;
  const memento = new MemoryMemento();
  const framework = new Framework();
  framework.impl(GlobalState, memento);
  framework.service(
    OpenInAppService,
    () => new OpenInAppService(memento, {} as never)
  );
  const provider = framework.provider();
  return { provider, service: provider.get(OpenInAppService), memento };
}

const original = BUILD_CONFIG.openInApp;

beforeEach(() => {
  window.history.replaceState({}, '', DOC_URL);
});

afterEach(() => {
  cleanup();
  BUILD_CONFIG.openInApp = original;
});

describe('open in app, turned off by the build', () => {
  test('the service reports it unavailable and never asks or redirects', () => {
    const { service, memento } = setup(false);
    memento.set('open-link-mode', OpenLinkMode.OPEN_IN_DESKTOP_APP);

    expect(service.available).toBe(false);
    service.bootstrap();
    expect(service.showOpenInAppBanner$.value).toBe(false);
    expect(service.showOpenInAppPage$.value).toBe(false);
    expect(service.getOpenLinkMode()).toBe(OpenLinkMode.OPEN_IN_WEB);
    expect(service.openLinkMode$.value).toBe(OpenLinkMode.OPEN_IN_WEB);

    service.showOpenInAppPage();
    expect(service.showOpenInAppPage$.value).toBe(false);
  });

  test('the open in app banner does not render', () => {
    const { provider, service } = setup(false);
    service.bootstrap();
    render(
      <I18nextProvider i18n={getOrCreateI18n()}>
        <FrameworkRoot framework={provider}>
          <OpenInAppCard />
        </FrameworkRoot>
      </I18nextProvider>
    );
    expect(screen.queryByTestId('open-in-app-card')).toBeNull();
  });

  test('with the build flag on, the stock banner still asks', () => {
    const { provider, service } = setup(true);
    service.bootstrap();
    expect(service.showOpenInAppBanner$.value).toBe(true);
    render(
      <I18nextProvider i18n={getOrCreateI18n()}>
        <FrameworkRoot framework={provider}>
          <OpenInAppCard />
        </FrameworkRoot>
      </I18nextProvider>
    );
    const card = screen.getByTestId('open-in-app-card');
    expect(card.dataset.hidden).toBe('false');
  });
});
