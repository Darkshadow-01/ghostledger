# Catalogue verification — 2026-12-02

Probe: HEAD→GET, 8000 ms timeout, 6 concurrent. User agent `GhostLedger-CatalogCheck/1.0 (+https://ghostledger.example/security)`.

| Outcome | Rows |
|---|---|
| Reachable (2xx/3xx) | 41 |
| Gone (404/410/NXDOMAIN) | 10 |
| Blocked (403/429/5xx/timeout) | 49 |

Rows before this run: 67 verified. Rows rewritten: 67.

| Broker | URL | Outcome | Detail |
|---|---|---|---|
| spokeo | https://www.spokeo.com/optout | ok | HTTP 200 |
| whitepages | https://www.whitepages.com/suppression-requests | ok | HTTP 200 |
| beenverified | https://www.beenverified.com/app/optout/search | blocked | HTTP 403 |
| intelius | https://www.intelius.com/opt-out | blocked | HTTP 403 |
| peoplelooker | https://www.peoplelooker.com/opt-out/ | blocked | HTTP 403 |
| peoplefinders | https://www.peoplefinders.com/opt-out | blocked | HTTP 403 |
| fastpeoplesearch | https://www.fastpeoplesearch.com/optout | blocked | HTTP 403 |
| truepeoplesearch | https://www.truepeoplesearch.com/removal | blocked | HTTP 403 |
| mylife | https://www.mylife.com/privacy/ | blocked | The operation was aborted due to timeout |
| ussearch | https://www.ussearch.com/opt-out | blocked | HTTP 403 |
| addresses-com | https://www.intelius.com/privacy-center/ | blocked | HTTP 403 |
| addresssearch-com | https://www.addresssearch.com/add-update-remove.php | ok | HTTP 200 |
| advancedpeoplesearch-com | https://advancedpeoplesearch.com/opt-out | blocked | The operation was aborted due to timeout |
| allpeople-com | https://allpeople.com/opt-out | gone | HTTP 404 |
| anywho-com | https://anywho.com/optout | blocked | HTTP 403 |
| checkpeople-com | https://checkpeople.com/opt-out | blocked | HTTP 403 |
| classmates-com | https://classmates.com/opt-out | blocked | HTTP 403 |
| cocofinder-com | https://cocofinder.com/opt-out | ok | HTTP 200 |
| contacts411-com | https://contacts411.com/optOut | blocked | fetch failed |
| easypeoplesearch-com | https://easypeoplesearch.com/opt-out | blocked | HTTP 403 |
| fastpeoplesearch-info | https://fastpeoplesearch.info/optout | blocked | fetch failed |
| fastpeoplesearch-io | https://fastpeoplesearch.io/opt-out | blocked | HTTP 502 |
| findpeoplefast-net | https://findpeoplefast.net/opt-out | blocked | HTTP 403 |
| findpeoplesearch-com | https://findpeoplesearch.com/optout | ok | HTTP 200 |
| freepeopledirectory-com | https://freepeopledirectory.com/optout | ok | HTTP 200 |
| freepeoplesearch-com | https://freepeoplesearch.com/opt-out | blocked | HTTP 403 |
| freepeoplesearch-io | https://freepeoplesearch.io/optout | blocked | HTTP 403 |
| gladiknow-com | https://gladiknow.com/opt-out | blocked | HTTP 403 |
| golookup-com | https://golookup.com/opt-out | ok | HTTP 200 |
| goodsearch-com | https://www.goodsearch.com/do-not-sell-my-info | blocked | The operation was aborted due to timeout |
| greatpeoplesearch-com | https://greatpeoplesearch.com/opt-out | blocked | HTTP 403 |
| greypages-com | https://greypages.com/opt-out | ok | HTTP 200 |
| familytreenow-com | https://familytreenow.com/do-not-sell | blocked | HTTP 403 |
| instantcheckmate-com | https://instantcheckmate.com/opt-out/ | blocked | HTTP 403 |
| radaris-com | https://radaris.com/opt-out | blocked | HTTP 403 |
| truthfinder-com | https://truthfinder.com/opt-out/ | blocked | HTTP 403 |
| privateeye-com | https://privateeye.com/opt-out | ok | HTTP 200 |
| americaphonebook-com | https://americaphonebook.com/opt-out | blocked | HTTP 403 |
| callersmart-com | https://callersmart.com/opt-out | blocked | HTTP 403 |
| emailtracer-com | https://emailtracer.com/optout | blocked | fetch failed |
| goreversephone-com | https://goreversephone.com/opt-out | ok | HTTP 200 |
| numlookup-com | https://numlookup.com/opt-out | gone | HTTP 404 |
| privatenumberchecker-com | https://privatenumberchecker.com/opt-out | blocked | HTTP 526 |
| reversephonecheck-com | https://reversephonecheck.com/optout/ | blocked | fetch failed |
| revealname-com | https://revealname.com/opt-out | ok | HTTP 200 |
| revealphoneowner-com | https://revealphoneowner.com/opt-out | blocked | The operation was aborted due to timeout |
| spydialer-com | https://www.spydialer.com/optout | blocked | HTTP 403 |
| usphonebook-com | https://www.usphonebook.com/opt-out | blocked | HTTP 403 |
| arrestrecords-com | https://arrestrecords.com/opt-out | gone | HTTP 404 |
| backgroundchecks-com | https://backgroundchecks.com/opt-out | blocked | The operation was aborted due to timeout |
| bumper-com | https://bumper.com/svc/optout/search/comprehensive_optouts | blocked | HTTP 403 |
| courthousedirect-com | https://courthousedirect.com/opt-out | blocked | HTTP 403 |
| criminalrecords-com | https://www.intelius.com/privacy-center/ | blocked | HTTP 403 |
| offenderradar-com | https://offenderradar.com/opt-out | gone | HTTP 404 |
| publicrecords-com | https://publicrecords.com/opt-out | gone | HTTP 404 |
| recordsfinder-com | https://recordsfinder.com/optout/ | ok | HTTP 200 |
| recordspage-org | https://recordspage.org/opt-out/ | ok | HTTP 200 |
| searchbug-com | https://www.searchbug.com/privacy-requests.aspx | ok | HTTP 200 |
| searchpublicrecords-com | https://searchpublicrecords.com/help-center/privacy-requests | blocked | HTTP 403 |
| searchquarry-com | https://www.searchquarry.com/privacy-choices/ | ok | HTTP 200 |
| staterecords-org | https://staterecords.org/optout | ok | HTTP 200 |
| idcrawl-com | https://idcrawl.com/opt-out | ok | HTTP 202 |
| idstrong-com | https://idstrong.com/optout/ | ok | HTTP 200 |
| idtrue-com | https://idtrue.com/optout/ | blocked | fetch failed |
| kidslivesafe-com | https://kidslivesafe.com/help-center/privacy-requests | blocked | HTTP 403 |
| peekyou-com | https://peekyou.com/opt-out | ok | HTTP 200 |
| pipl-com | https://pipl.com/privacy-center | ok | HTTP 200 |
| google-results-about-you | https://myactivity.google.com/results-about-you | ok | HTTP 200 |
| microsoft-bing | https://www.bing.com/webmasters/suppresscontent | ok | HTTP 200 |
| yahoo-search | https://m.privacy.yahoo.com/ | blocked | The operation was aborted due to timeout |
| duckduckgo | https://duckduckgo.com/privacy | ok | HTTP 200 |
| facebook-off-facebook | https://accountscenter.facebook.com/ | ok | HTTP 200 |
| instagram | https://www.instagram.com/accounts/remove/request/permanent/ | ok | HTTP 200 |
| x-twitter | https://twitter.com/settings/account | blocked | HTTP 403 |
| tiktok | https://www.tiktok.com/privacy/overview/en | ok | HTTP 200 |
| linkedin | https://www.linkedin.com/psettings/guest-controls | blocked | HTTP 502 |
| youtube | https://myaccount.google.com/deleteservice | gone | HTTP 404 |
| reddit | https://www.reddit.com/settings | ok | HTTP 200 |
| snapchat | https://accounts.snapchat.com/ | ok | HTTP 200 |
| pinterest | https://www.pinterest.com/settings/ | ok | HTTP 200 |
| discord | https://discord.com/privacy-choices | ok | HTTP 200 |
| telegram | https://my.telegram.org/auth | ok | HTTP 200 |
| twitch | https://www.twitch.tv/user/delete-account | ok | HTTP 200 |
| threads | https://accountscenter.facebook.com/ | ok | HTTP 200 |
| bluesky | https://bsky.app/settings | gone | HTTP 404 |
| github | https://github.com/settings/admin | ok | HTTP 200 |
| spotify | https://support.spotify.com/article/close-account/ | ok | HTTP 200 |
| steam | https://help.steampowered.com/ | ok | HTTP 200 |
| whatsapp | https://faq.whatsapp.com/541221713222718 | ok | HTTP 200 |
| quora | https://www.quora.com/settings/privacy | blocked | HTTP 403 |
| tumblr | https://www.tumblr.com/settings/account | ok | HTTP 200 |
| mastodon | https://docs.joinmastodon.org/user/profile/#delete-account | ok | HTTP 200 |
| vimeo | https://vimeo.help/hc/en-us/articles/224911027-Deleting-your-account | blocked | fetch failed |
| soundcloud | https://soundcloud.com/you/settings | gone | HTTP 404 |
| gitlab | https://docs.gitlab.com/ee/user/profile/account/delete_account.html | ok | HTTP 200 |
| stackoverflow | https://stackoverflow.com/help/delete-account | blocked | HTTP 403 |
| medium | https://help.medium.com/hc/en-us/articles/225339908-Delete-or-deactivate-your-account | blocked | HTTP 403 |
| patreon | https://privacy.patreon.com/ | ok | HTTP 200 |
| etsy | https://help.etsy.com/hc/en-us/articles/115015699967-How-to-Close-Your-Account | gone | HTTP 404 |
| ebay | https://www.ebay.com/help/account/changing-account-settings/closing-account?id=4199 | gone | HTTP 404 |
