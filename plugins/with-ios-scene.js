const { withAppDelegate, withInfoPlist } = require('expo/config-plugins');

const sceneSetup = `
- (void)connectMainScene:(UIWindowScene *)scene options:(UISceneConnectionOptions *)options
{
  NSMutableDictionary *launchOptions = [self.sceneLaunchOptions mutableCopy] ?: [NSMutableDictionary new];
  UIOpenURLContext *urlContext = options.URLContexts.anyObject;
  if (urlContext) {
    launchOptions[UIApplicationLaunchOptionsURLKey] = urlContext.URL;
  }
  NSUserActivity *activity = options.userActivities.anyObject;
  if (activity) {
    launchOptions[UIApplicationLaunchOptionsUserActivityDictionaryKey] =
      @{@"UIApplicationLaunchOptionsUserActivityKey": activity};
  }

  UIView *rootView = [self.rootViewFactory viewWithModuleName:self.moduleName
                                          initialProperties:self.initialProps
                                              launchOptions:launchOptions];
  UIViewController *controller = [self createRootViewController];
  [self setRootView:rootView toRootViewController:controller];
  self.window = [[UIWindow alloc] initWithWindowScene:scene];
  self.window.rootViewController = controller;
  self.sceneLaunchOptions = nil;
}
`;

const sceneDelegate = `
@interface RouteRunnerSceneDelegate : UIResponder <UIWindowSceneDelegate>
@property (nonatomic, strong) UIWindow *window;
@end

@implementation RouteRunnerSceneDelegate

- (void)scene:(UIScene *)scene willConnectToSession:(UISceneSession *)session options:(UISceneConnectionOptions *)options
{
  if (![scene isKindOfClass:[UIWindowScene class]]) return;
  AppDelegate *appDelegate = (AppDelegate *)UIApplication.sharedApplication.delegate;
  [appDelegate connectMainScene:(UIWindowScene *)scene options:options];
  self.window = appDelegate.window;
  [self.window makeKeyAndVisible];
}

- (void)scene:(UIScene *)scene openURLContexts:(NSSet<UIOpenURLContext *> *)URLContexts
{
  AppDelegate *appDelegate = (AppDelegate *)UIApplication.sharedApplication.delegate;
  for (UIOpenURLContext *context in URLContexts) {
    NSMutableDictionary *options = [NSMutableDictionary new];
    options[UIApplicationOpenURLOptionsSourceApplicationKey] = context.options.sourceApplication;
    options[UIApplicationOpenURLOptionsAnnotationKey] = context.options.annotation;
    options[UIApplicationOpenURLOptionsOpenInPlaceKey] = @(context.options.openInPlace);
    [appDelegate application:UIApplication.sharedApplication openURL:context.URL options:options];
  }
}

- (void)scene:(UIScene *)scene continueUserActivity:(NSUserActivity *)userActivity
{
  AppDelegate *appDelegate = (AppDelegate *)UIApplication.sharedApplication.delegate;
  [appDelegate application:UIApplication.sharedApplication continueUserActivity:userActivity
        restorationHandler:^(NSArray<id<UIUserActivityRestoring>> *objects) {}];
}

@end
`;

module.exports = function withIOSScene(config) {
  config = withInfoPlist(config, (mod) => {
    mod.modResults.UIApplicationSceneManifest = {
      UIApplicationSupportsMultipleScenes: false,
      UISceneConfigurations: {
        UIWindowSceneSessionRoleApplication: [{
          UISceneConfigurationName: 'Default Configuration',
          UISceneDelegateClassName: 'RouteRunnerSceneDelegate',
        }],
      },
    };
    return mod;
  });

  return withAppDelegate(config, (mod) => {
    const source = mod.modResults.contents;
    if (source.includes('@implementation RouteRunnerSceneDelegate')) return mod;
    if (mod.modResults.language !== 'objcpp' ||
        !source.includes('@implementation AppDelegate') ||
        !source.includes('  self.moduleName = @"main";')) {
      throw new Error('UIScene plugin expected the Expo SDK 52 Objective-C++ AppDelegate.');
    }

    mod.modResults.contents = source
      .replace('@implementation AppDelegate', `#import <React-RCTAppDelegate/RCTRootViewFactory.h>

@interface AppDelegate ()
@property (nonatomic, copy) NSDictionary *sceneLaunchOptions;
@end

@implementation AppDelegate
${sceneSetup}`)
      .replace('  self.moduleName = @"main";', `  self.sceneLaunchOptions = launchOptions;
  self.automaticallyLoadReactNativeWindow = NO;
  self.moduleName = @"main";`) + sceneDelegate;
    return mod;
  });
};
