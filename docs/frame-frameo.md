# Frameo 디지털 액자 설정 안내

Frameo 앱이 설치된 안드로이드 디지털 액자에서, 전원을 켜면 차곡모아 [액자 화면](operations.md#디지털-액자)이 전체 화면으로 열리도록 설정한 사례입니다. PC 에서 `adb` 로 키오스크 앱을 설치하고 Frameo 와 펌웨어 업데이트 앱을 끕니다. 액자를 분해하거나 펌웨어를 바꾸지 않습니다.

<table>
  <tr>
    <td width="50%" align="center"><img src="assets/screenshots/ko/frame-device.webp" width="280" alt="세로로 세운 액자의 낮 화면. 담요 위에서 잠든 아기 사진 위에 오늘 날짜와 시각, 아이 이름과 촬영 당시 나이"></td>
    <td width="50%" align="center"><img src="assets/screenshots/ko/frame-device-night.webp" width="280" alt="세로로 세운 액자의 밤 화면. 검은 바탕 가운데 날짜와 시각"></td>
  </tr>
  <tr>
    <td align="center">낮: 사진 슬라이드쇼</td>
    <td align="center">밤: 날짜와 시각만 어둡게</td>
  </tr>
</table>

## 대상과 한계

기기 한 대에서 확인한 내용입니다. 다른 액자는 칩과 안드로이드 버전이 달라 결과가 다를 수 있으므로, [기기 확인](#기기-확인)에서 조건을 먼저 확인하십시오.

| 항목 | 확인한 기기 |
| --- | --- |
| 제품 | 프레미오 10.1인치 (`YM-DF1003`) |
| 칩 | Rockchip `rk3326`, `armeabi-v7a` (32비트) |
| 안드로이드 | 8.1.0 |
| Android System WebView | 106.0.5249.126 |
| 메모리 | 1GB |
| 화면 | 1280x800 |
| Frameo | 1.29.13 |
| 차곡모아 | 1.7.0 |

- 차곡모아는 Frameo 와 관계가 없으며, 이 방법은 Frameo 나 액자 제조사가 지원하는 것이 아닙니다. 순서를 건너뛰면 액자에 검은 화면만 남을 수 있습니다.
- 설정한 뒤에는 Frameo 앱으로 사진을 받을 수 없습니다. Frameo 를 지우지 않고 꺼 두므로 다시 켤 수 있습니다([되돌리기](#되돌리기)).
- 제조사의 펌웨어 업데이트도 꺼 둡니다.

## 준비물

- 차곡모아 1.1.0 이상을 https 주소로 운영 중인 서버
- PC 와 USB-A to USB-C 데이터 케이블. 충전 전용 케이블은 안 되며, C to C 케이블로는 액자가 인식되지 않았습니다.
- `adb`. Windows 에서는 `winget install --id Google.PlatformTools -e` 로 설치하고 터미널을 새로 엽니다. macOS 와 Linux 에서는 [Android SDK Platform-Tools](https://developer.android.com/tools/releases/platform-tools) 를 내려받습니다.
- 2.4GHz Wi-Fi. 확인한 기기는 5GHz 네트워크가 목록에 나오지 않았습니다.

## 기기 확인

1. 액자의 Frameo 설정 → 소개에서 베타 프로그램을 켠 다음 "ADB 액세스"를 켭니다. "ADB 액세스"는 베타 프로그램을 켜야 나타날 수 있습니다.
2. 액자의 USB 단자와 PC 를 케이블로 연결합니다. 확인한 기기는 `DC` 라고 적힌 USB-C 단자가 전원과 데이터를 함께 받으며, PC 의 USB 전원만으로 켜집니다.
3. 액자 화면에 USB 디버깅 허용 창이 뜨면 허용합니다.
4. 연결을 확인합니다. 목록에 `device` 로 나오면 됩니다.

   ```
   adb devices
   ```

5. 안드로이드와 WebView 버전을 확인합니다.

   ```
   adb shell getprop ro.build.version.release
   adb shell "dumpsys package com.android.webview | grep versionName"
   ```

   - 안드로이드 8 이상이어야 합니다. 6, 7 에서는 Frameo 를 끄는 데 root 권한이 필요하다는 [안내](https://docs.immichkiosk.app/misc/frameo/)가 있습니다.
   - WebView 가 106 보다 낮으면 차곡모아 액자 화면을 지원하지 않으므로 더 진행하지 마십시오. 아무것도 나오지 않으면 `adb shell dumpsys webviewupdate` 로 확인합니다.

6. 지금 홈 앱의 이름을 적어 둡니다. [되돌릴](#되돌리기) 때 필요하며, 키오스크 앱을 설치한 뒤에는 다른 값이 나옵니다.

   ```
   adb shell cmd package resolve-activity --brief -c android.intent.category.HOME -a android.intent.action.MAIN
   ```

## 키오스크 앱 설치

주소 하나를 전체 화면으로 열고 홈 앱 역할을 하는 [Webview Kiosk](https://github.com/nktnet1/webview-kiosk) 를 씁니다. 확인한 버전은 0.26.29 이며, 다른 버전은 메뉴와 여는 방법이 다를 수 있습니다.

1. [F-Droid](https://f-droid.org/packages/uk.nktnet.webviewkiosk/) 에서 APK 를 내려받습니다.
2. 설치하고 실행합니다.

   ```
   adb install 내려받은-파일.apk
   adb shell am start -n uk.nktnet.webviewkiosk/.MainActivity
   ```

3. 액자 화면의 왼쪽 위 구석을 빠르게 10번 누르면 Kiosk Control Panel 이 뜹니다. Settings 로 들어가 다음을 바꿉니다. 나머지는 기본값으로 둡니다.

   | 위치 | 항목 | 값 |
   | --- | --- | --- |
   | Web Content | Home URL | `https://내-주소/frame` |
   | Appearance | Address Bar Mode | Hidden |
   | Appearance | Floating Toolbar Mode | Hidden |
   | Appearance | Immersive Mode | Always On |
   | Web Lifecycle | Refresh on Loading Error Interval (seconds) | 15 |
   | Device | Keep Screen On | True |

4. 주소 표시줄과 버튼을 숨긴 상태에서 왼쪽 위 구석을 10번 눌러 Kiosk Control Panel 이 다시 뜨는지 확인합니다. 이어서 Settings → 오른쪽 위 메뉴 → Settings 를 눌러 안드로이드 설정이 열리는지도 확인합니다. Frameo 를 끈 뒤 `adb` 연결이 끊기면 이 경로로만 Wi-Fi 를 설정할 수 있습니다.

## Frameo 와 펌웨어 업데이트 끄기

홈 앱만 키오스크 앱으로 바꾸면 부족합니다. Frameo 는 부팅할 때 스스로 실행되어 화면을 덮고 홈 앱도 Frameo 로 되돌리므로, Frameo 를 꺼야 키오스크 앱이 홈으로 남습니다.

반드시 앞 절의 4번까지 확인한 다음 실행하십시오. 다른 홈 앱 없이 Frameo 를 끄면 검은 화면만 남습니다. 같은 칩의 안드로이드 11 기기에서는 Frameo 를 끈 직후 `adb` 연결이 끊기고 Wi-Fi 도 다시 연결해야 했다는 [기록](https://github.com/wesbos/photo-frame-dashboard/blob/main/docs/frameo-rk3326-s101.md)이 있습니다. 확인한 기기에서는 USB 로 연결한 `adb` 가 끊기지 않았습니다.

1. Frameo 를 끄고 키오스크 앱을 홈으로 지정합니다.

   ```
   adb shell pm disable-user --user 0 net.frameo.frame
   adb shell cmd package set-home-activity uk.nktnet.webviewkiosk/.HomeActivity
   ```

2. 홈 앱이 바뀌었는지 확인합니다. `uk.nktnet.webviewkiosk/.HomeActivity` 가 나와야 하며, 그 전에는 케이블을 뽑거나 다시 시작하지 마십시오.

   ```
   adb shell cmd package resolve-activity --brief -c android.intent.category.HOME -a android.intent.action.MAIN
   ```

3. 펌웨어 업데이트 앱을 끕니다. 업데이트가 설치되면 Frameo 가 다시 켜지거나 위 설정이 풀릴 수 있습니다. 아직 Wi-Fi 에 연결하지 않은 액자라면 연결하기 전에, 이미 연결된 액자라면 바로 끕니다. 패키지 이름은 기기마다 다르며, 확인한 기기에서는 다음 두 개였습니다.

   ```
   adb shell pm disable-user --user 0 com.adups.fota
   adb shell pm disable-user --user 0 android.rockchip.update.service
   ```

## Wi-Fi 와 차곡모아 연결

1. Wi-Fi 설정을 엽니다. 액자 화면에서 Kiosk Control Panel → Settings → 오른쪽 위 메뉴 → Settings 로 안드로이드 설정에 들어가거나, PC 에서 바로 엽니다.

   ```
   adb shell am start -a android.settings.WIFI_SETTINGS
   ```

2. 네트워크를 골라 연결합니다.
3. 액자의 홈으로 돌아가면 6자리 코드가 나옵니다. PC 에서는 `adb shell input keyevent 3` 으로 돌아갑니다. 확인한 기기의 안드로이드 설정에는 홈 버튼이 없으므로, PC 가 없으면 전원을 뽑았다가 다시 꽂습니다.
4. 휴대폰에서 관리자나 보호자로 로그인하고 설정 → 우리 집 → 디지털 액자에 코드를 입력합니다. 자세한 내용은 [연결](operations.md#연결)에 있습니다.

## 재부팅 확인

1. `adb reboot` 로 다시 시작한 뒤 사진이 나오는지 확인합니다.
2. 업데이트 앱이 꺼져 있는지 확인합니다. 아무것도 나오지 않아야 합니다. 숫자가 나오면 끈 뒤에도 다시 실행되는 앱이므로, [같은 칩 기기의 기록](https://github.com/wesbos/photo-frame-dashboard/blob/main/docs/frameo-rk3326-s101.md)에 있는 방법을 참고하십시오.

   ```
   adb shell pidof com.adups.fota
   adb shell pidof android.rockchip.update.service
   ```

3. USB 케이블을 뽑고 전원 어댑터만 꽂아 켠 뒤에도 사진이 나오는지 확인합니다.

코드는 다시 입력하지 않아도 됩니다. 밤 시간(기본 22:00~07:00)에는 사진 대신 날짜와 시각이 나오면 정상입니다. 확인한 기기는 배터리가 없어 전원을 뽑으면 바로 꺼지고, 꽂으면 스스로 켜집니다.

## 설정 변경과 USB 디버깅

Wi-Fi 나 주소를 바꾸는 일은 PC 없이 액자 화면에서 할 수 있습니다. 왼쪽 위 구석을 3초 안에 10번 눌러 Kiosk Control Panel 로 들어갑니다. 안드로이드 설정에서 나올 때는 전원을 뽑았다가 다시 꽂습니다.

액자를 쓰는 가족에게는 Wi-Fi 연결 방법만 그림으로 정리한 [액자 와이파이 연결하기](assets/frame-wifi-manual.pdf)(PDF, 10쪽)를 전달하십시오. 확인한 기기의 가로 화면을 기준으로 만들었습니다.

앱을 설치하거나 Frameo 를 다시 켜는 일에는 `adb` 가 필요하므로 USB 디버깅을 켜 두는 것을 권장합니다. Frameo 를 꺼 둔 동안에는 "ADB 액세스" 메뉴를 쓸 수 없어, USB 디버깅을 끄면 다시 켜기 어려울 수 있습니다. 처음 연결하는 PC 는 액자 화면에서 허용을 눌러야 접근할 수 있습니다.

차곡모아 서버를 업그레이드한 뒤에는 [업그레이드한 뒤](operations.md#업그레이드한-뒤)를 참고하십시오.

## 되돌리기

Frameo 를 다시 켜고 홈 앱으로 지정하는 방법입니다. 전체 과정을 끝까지 실행해 보지는 않았습니다.

1. 다음을 실행합니다. `set-home-activity` 뒤에는 [기기 확인](#기기-확인)에서 적어 둔 홈 앱 이름을 넣습니다. 아래는 확인한 기기의 값입니다.

   ```
   adb shell pm enable net.frameo.frame
   adb shell pm enable com.adups.fota
   adb shell pm enable android.rockchip.update.service
   adb shell cmd package set-home-activity net.frameo.frame/.ui.activities.AWaitForDeferredInitCompleted
   adb reboot
   ```

2. Frameo 가 뜨는 것을 확인한 다음 키오스크 앱을 지웁니다. Frameo 가 뜨지 않는데 지우면 검은 화면만 남을 수 있습니다.

   ```
   adb uninstall uk.nktnet.webviewkiosk
   ```

3. 차곡모아에서 액자 [연결을 끊습니다](operations.md#연결-끊기).

## 문제 해결

- **`adb devices` 에 아무것도 나오지 않음**: 케이블이 USB-A to USB-C 이고 데이터를 지원하는지 확인하고, PC 의 다른 USB 포트에 꽂아 봅니다. 확인한 기기는 본체 앞쪽 포트에서는 인식되지 않고 뒤쪽 메인보드 포트에서 인식되었습니다.
- **`unauthorized` 로 나옴**: 액자 화면의 USB 디버깅 허용 창에서 허용을 누릅니다. 창이 없으면 케이블을 꽂은 채 "ADB 액세스"를 껐다 켭니다. Frameo 를 끄기 전에만 쓸 수 있는 방법입니다.
- **Wi-Fi 목록에 네트워크가 없음**: 5GHz 전용 이름인지 확인하고 공유기의 2.4GHz 네트워크에 연결합니다.
- **https 주소에서 인증서 오류**: 액자의 시계가 틀리면 인증서를 거부할 수 있습니다. 확인한 기기는 처음에 시계가 펌웨어 날짜에 멈춰 있었고, Wi-Fi 에 연결한 지 약 30초 뒤 자동으로 맞춰졌습니다.
- **전원을 켰는데 "연결 중"에서 멈춤**: 액자가 서버에 연결하지 못하는 상태입니다. Wi-Fi 와 Home URL 을 확인합니다. 연결되면 자동으로 사진이 나옵니다.
