/** Synthetic Android bridge for Money presentation tests. It never opens a provider. */
export function moneyNativeStandIn() {
  const methods = (names: string[]) => names.map(name => ({name, rtype: 'promise'}));
  const calls: {plugin: string; method: string}[] = [];
  const answers: Record<string, Record<string, unknown>> = {
    LemmaNative: {
      notificationStatus: {permission: 'granted', exactAlarms: true, channelsBlocked: []},
      studyModeStatus: {access: false, enabled: false, active: false}, calendarStatus: {permission: 'prompt'},
      voiceAvailable: {available: false}, timerPendingActions: {actions: []}, shareTake: {items: []},
      calendarList: {calendars: []}, remindersSet: {scheduled: 0}, calendarBusy: {busy: []},
      moneyIntakePending: {ownerId: '11111111-1111-4111-8111-111111111111', items: []},
      moneyIntakeStatus: {smsPermission: 'prompt', notificationAccess: false, smsEnabled: false, notificationsEnabled: false, pending: 0},
    },
    App: {getInfo: {version: '1.0.0', build: '1', id: 'test.lemma.money', name: 'Lemma'}, getState: {isActive: true}, getLaunchUrl: {}},
  };
  Object.assign(window, {
    __moneyNativeCalls: calls,
    androidBridge: {postMessage() {}},
    Capacitor: {
      isNativePlatform: () => true, getPlatform: () => 'android',
      PluginHeaders: [
        {name: 'LemmaNative', methods: [...methods(['setSession', 'clearSession', 'timerUpdate', 'timerClear', 'timerPendingActions', 'timerAckActions',
          'notificationStatus', 'requestNotifications', 'openNotificationSettings', 'openExactAlarmSettings', 'remindersSet', 'studyModeStatus',
          'studyModeSetEnabled', 'calendarStatus', 'calendarRequest', 'calendarList', 'calendarSync', 'calendarRemoveAll', 'calendarBusy',
          'shareTake', 'voiceAvailable', 'voiceRecognise', 'shortcutsSet', 'shareFile', 'removeListener', 'moneyIntakePending', 'moneyIntakeStatus']),
        {name: 'addListener', rtype: 'callback'}]},
        {name: 'App', methods: [...methods(['getInfo', 'getState', 'getLaunchUrl', 'exitApp', 'minimizeApp', 'toggleBackButtonHandler', 'removeListener', 'removeAllListeners']), {name: 'addListener', rtype: 'callback'}]},
        {name: 'SystemBars', methods: methods(['setStyle', 'show', 'hide', 'setAnimation'])},
        {name: 'Haptics', methods: methods(['impact', 'notification', 'vibrate', 'selectionStart', 'selectionChanged', 'selectionEnd'])},
        {name: 'SplashScreen', methods: methods(['hide', 'show'])},
        {name: 'Browser', methods: [...methods(['open', 'close', 'removeAllListeners']), {name: 'addListener', rtype: 'callback'}]},
      ],
      nativePromise: (plugin: string, method: string) => {
        calls.push({plugin, method});
        return Promise.resolve(answers[plugin]?.[method] ?? {});
      },
      nativeCallback: () => 'money-fixture-listener',
    },
  });
  localStorage.setItem('lemma.android.welcomeSeen', 'true');
  localStorage.setItem('lemma.android.notificationsAsked', 'true');
}
