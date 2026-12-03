# Blender 실험대와 시점 탐색

[Blender 원본](../models/suspension-rig.blend)은 편집 가능한 부품과 재질을 담고 있습니다. 시험대와 휠은 조립 위치에 있고, 스트럿과 암은 옆에 배치되어 있습니다. [Blender Python 스크립트](../scripts/model-suspension.py)는 같은 형상에서 편집용 원본과 GLB를 생성합니다.

```powershell
& 'C:/Program Files/Blender Foundation/Blender 4.4/blender.exe' --background --factory-startup --python-exit-code 1 --python scripts/model-suspension.py
```

GLB는 `src/assets/suspension-rig.glb`에 생성됩니다. 하나의 움직이는 부품에서 같은 재질을 쓰는 메시를 묶고, 텍스처가 필요 없는 표면에는 PBR 금속성·거칠기 값을 사용합니다. Vite는 해시가 포함된 경로로 자산을 배포합니다. 웹 오프라인 캐시와 Electron 배포본도 이 파일을 포함합니다.

| Blender 노드 | 표시 동작 |
| --- | --- |
| `BeltFrame`, `RollerLeft`, `RollerRight` | 시험대 프레임과 벨트 이동 거리에 맞춘 롤러 회전 |
| `HolderFrame` | 차체 변위에 따른 홀더 위치 |
| `WheelRim`, `BrakeRotor`, `BrakeCaliper`, `TireCarcass` | 허브의 위치와 캠버를 따르며 림과 로터만 회전. 카커스는 접지 압축량으로 변형 |
| `DamperShell`, `StrutShell`, `ForgedArm` | 댐퍼 스트로크와 링크 피벗을 따라 이동. 댐퍼 외통 색은 감쇠 소산 전력에 반응 |

노면 형상, 코일 피치와 접지 자국은 시점별 물리 상태로 갱신합니다. 댐퍼 단면에서 내부 피스톤과 로드의 상대 이동을 관찰할 수 있습니다. 감쇠 소산 전력은 힘과 상대 속도의 곱으로 계산합니다. 표면 온도와 내부 유동은 이 ¼ 차량 모델의 계산 항목에 포함되지 않습니다.

타임라인은 현재 시험의 최근 3,600개 물리 샘플(약 30초)과 최신 계산 시점을 사용합니다. 슬라이더는 기록된 샘플로 이동하고 `Home`·`End`는 양 끝으로 이동합니다. 재생은 설정 배속으로 기록을 따라가며 끝에 도달하면 일시정지합니다. 초기화나 시험 조건 변경은 새 기록을 시작합니다. 변화량은 화면에 남은 첫 샘플을 기준으로 표시합니다. 정착 추정은 유한한 노면 자극이 끝난 후 이동량과 속도가 허용 범위 안에서 최소 0.5초 유지된 경우 표시합니다.
