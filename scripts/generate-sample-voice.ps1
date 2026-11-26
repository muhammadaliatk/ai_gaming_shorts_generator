# Generates samples/voice/narration.wav with the Windows built-in speech synthesizer
# (System.Speech / SAPI - ships with Windows, free, offline). Used by tests and demos.
param([string]$OutFile = "$PSScriptRoot\..\samples\voice\narration.wav")

Add-Type -AssemblyName System.Speech
$dir = Split-Path -Parent $OutFile
New-Item -ItemType Directory -Force -Path $dir | Out-Null

$text = @"
What is up everyone, welcome back to another highlight reel.
Tonight we are cruising through the neon city, and the cops are already on our tail.
Next up, the final lap. Two hundred and eighty seven kilometers per hour, and we take first place.
Then we build a whole fortress before the night falls.
The zone is closing fast, four squads left, and only thirty bullets in the magazine.
And finally, wave seven in deep space. Shields at eighty percent.
If you enjoyed this, hit subscribe for more gaming shorts.
"@

$s = New-Object System.Speech.Synthesis.SpeechSynthesizer
$s.Rate = 0
$fmt = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(22050, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)
$s.SetOutputToWaveFile((Resolve-Path -LiteralPath $dir).Path + "\" + (Split-Path -Leaf $OutFile), $fmt)
$s.Speak($text)
$s.Dispose()
Write-Output "wrote $OutFile"
