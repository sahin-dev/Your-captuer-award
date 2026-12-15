

export function registerListeners (){

    require('./listeners/logger.event')
    require ('./listeners/notification.event')
    require('./listeners/contest.event')
    // No level listener: a new account is created at APPRENTICE
    // (newUserLevelData in Level/level.config) and earns STUDENT and above
    // through levelService.evaluateAndUpdateUserLevel.
}