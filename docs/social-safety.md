# JOYRYDE moderation and review checks

## Handling a report

A rider can hold a message to report or block its author, use Report beside a post or comment, or report a profile in Friends. Support is available at support@joyrydeapp.com. A block removes the friendship. A report alone does not block a person.

The designated moderator should check Friends → Report inbox and the profile-photo queue daily. Aim to assess new reports within 24 hours and escalate credible immediate threats immediately. This is a proposed operating schedule. The app does not staff or monitor the inbox.

1. Review only the reported item. Review content retrieves its text and attachment on demand. Do not export private media or request an unrelated conversation.
2. Remove a violating item after confirming the author and context. Removing a post also removes its comments. For a profile photo, use the separate photo queue. For older reports with no linked object or for repeated abuse, escalate to the operator using the report ID.
3. Mark resolved for reports that need no removal or after the separate action has been confirmed. Never mark an unresolved incident complete just to empty the queue.
4. For reports received by email, respond without disclosing anyone else's data. Keep sensitive content out of tickets and screenshots. Verify affected content is no longer accessible.

## Release checks

- Use two disposable test accounts in staging and a separate moderator. Check profile, group text, photo, direct message, post and comment paths. Confirm a normal account cannot inspect the queue or inspect unrelated items.
- Confirm the live web policy matches the copy under web/auth/privacy, the support mailbox receives mail and App Store Connect uses the correct public policy URL and disclosures.
- Supply review credentials securely in App Store Connect. Seed a synthetic group, meetup, sample post and messages with no personal addresses. Include instructions for reviewing a route before joining, checking automatic group sharing and privacy zones, ending the ride, reporting an item and deleting a disposable account. Do not commit credentials.
- The filter checks selected abusive text and exact removed image payloads. It is not a visual classifier. Monitor reports for evasion and false positives.
