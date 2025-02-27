# Usage

```
mkdir -p tmp/samples/human
cp $HUMAN_SAMPLES/*.mp3 tmp/samples/human
mkdir -p tmp/samples/machine
cp $MACHINE_SAMPLES/*.mp3 tmp/samples/machine
npm ci
npm test
```
